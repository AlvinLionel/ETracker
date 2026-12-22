use crate::infrastructure::database::Database;
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Query, State},
    http::StatusCode,
    routing::{get, post},
};
use axum_server::tls_rustls::RustlsConfig;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac, digest::KeyInit};
use rcgen::generate_simple_self_signed;
use reqwest::{Client, Response, tls::TlsInfo};
use serde::{Deserialize, Serialize};
use sha2_11::{Digest, Sha256};
use std::{
    net::{IpAddr, SocketAddr, UdpSocket},
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use uuid::Uuid;
use zeroize::Zeroize;

/// The sync wire protocol version is intentionally independent of the local
/// SQLite schema version. Peers negotiate this value before exchanging data.
pub const PROTOCOL_VERSION: u16 = 1;
const SESSION_LIFETIME: Duration = Duration::from_secs(180);
const MAX_AUTH_FAILURES: u8 = 5;
const AUTH_CONTEXT: &[u8] = b"etracker-local-sync-auth-v1";
type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairingInvite {
    pub protocol_version: u16,
    pub session_id: String,
    pub host: String,
    pub port: u16,
    pub expires_in_seconds: u16,
    pub certificate_sha256: String,
    pub pairing_secret: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncPeerPreview {
    pub protocol_version: u16,
    pub session_id: String,
    pub inventory: SyncInventory,
}

#[derive(Debug, Clone, Serialize)]
pub struct SyncHostStatus {
    pub running: bool,
    pub expired: bool,
    pub invite_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncInventory {
    pub protocol_version: u16,
    pub accounts: u64,
    pub categories: u64,
    pub transactions: u64,
    pub budget_templates: u64,
    pub budget_periods: u64,
    pub savings_goals: u64,
    pub subscriptions: u64,
    pub completed_imports: u64,
}

struct PairingSession {
    id: Uuid,
    secret: [u8; 32],
    expires: tokio::time::Instant,
    challenges: u8,
    failures: u8,
    latest_challenge: Option<[u8; 32]>,
    authenticated: bool,
}

impl PairingSession {
    fn new(
        host: String,
        port: u16,
        certificate_der: &[u8],
    ) -> Result<(Self, PairingInvite), String> {
        let mut secret = [0u8; 32];
        getrandom::fill(&mut secret)
            .map_err(|_| "A secure pairing secret could not be created.")?;
        let id = Uuid::new_v4();
        let fingerprint = Sha256::digest(certificate_der);
        let invite = PairingInvite {
            protocol_version: PROTOCOL_VERSION,
            session_id: id.to_string(),
            host,
            port,
            expires_in_seconds: SESSION_LIFETIME.as_secs() as u16,
            certificate_sha256: fingerprint
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect(),
            pairing_secret: URL_SAFE_NO_PAD.encode(secret),
        };
        Ok((
            Self {
                id,
                secret,
                expires: tokio::time::Instant::now() + SESSION_LIFETIME,
                challenges: 0,
                failures: 0,
                latest_challenge: None,
                authenticated: false,
            },
            invite,
        ))
    }

    fn challenge(&mut self, requested_id: Uuid) -> Result<[u8; 32], String> {
        if self.id != requested_id || self.expires <= tokio::time::Instant::now() {
            return Err("The temporary sync session is unavailable or expired.".into());
        }
        if self.authenticated || self.challenges >= MAX_AUTH_FAILURES {
            return Err("This temporary sync invitation is no longer available.".into());
        }
        let mut nonce = [0u8; 32];
        getrandom::fill(&mut nonce)
            .map_err(|_| "A secure pairing challenge could not be created.")?;
        self.challenges += 1;
        self.latest_challenge = Some(nonce);
        Ok(nonce)
    }

    fn authenticate(&mut self, request: &InventoryRequest) -> Result<(), String> {
        if self.expires <= tokio::time::Instant::now() || self.id != request.session_id {
            return Err("The temporary sync session is unavailable or expired.".into());
        }
        if self.authenticated || self.failures >= MAX_AUTH_FAILURES {
            return Err("This temporary sync invitation is no longer available.".into());
        }
        let challenge = self
            .latest_challenge
            .take()
            .ok_or("Request a new pairing challenge.")?;
        if URL_SAFE_NO_PAD
            .decode(&request.server_nonce)
            .ok()
            .as_deref()
            != Some(challenge.as_slice())
        {
            self.failures = self.failures.saturating_add(1);
            return Err("The pairing challenge is invalid. Try again.".into());
        }
        let client_nonce = decode_nonce(&request.client_nonce)?;
        let proof = URL_SAFE_NO_PAD
            .decode(&request.proof)
            .map_err(|_| "The pairing proof is invalid.")?;
        let mut mac = HmacSha256::new_from_slice(&self.secret)
            .map_err(|_| "The pairing secret is invalid.")?;
        mac.update(AUTH_CONTEXT);
        mac.update(self.id.as_bytes());
        mac.update(&challenge);
        mac.update(&client_nonce);
        if mac.verify_slice(&proof).is_err() {
            self.failures = self.failures.saturating_add(1);
            return Err("The phone could not authenticate with this invitation.".into());
        }
        if request.inventory.protocol_version != PROTOCOL_VERSION {
            return Err("The phone uses an incompatible sync protocol.".into());
        }
        self.authenticated = true;
        self.secret.zeroize();
        Ok(())
    }
}

impl Drop for PairingSession {
    fn drop(&mut self) {
        self.secret.zeroize();
    }
}

#[derive(Serialize, Deserialize)]
struct ChallengeQuery {
    session_id: String,
}

#[derive(Serialize)]
struct ChallengeResponse {
    session_id: String,
    nonce: String,
}

#[derive(Serialize, Deserialize)]
struct InventoryRequest {
    session_id: Uuid,
    server_nonce: String,
    client_nonce: String,
    proof: String,
    inventory: SyncInventory,
}

#[derive(Clone)]
struct EndpointState {
    session: Arc<Mutex<PairingSession>>,
    app: AppHandle,
}

struct ActiveHost {
    invite_json: String,
    expires: tokio::time::Instant,
    handle: axum_server::Handle<SocketAddr>,
}

#[derive(Clone, Default)]
pub struct SyncHost {
    active: Arc<Mutex<Option<ActiveHost>>>,
}

impl SyncHost {
    pub async fn start(&self, app: AppHandle) -> Result<String, String> {
        #[cfg(target_os = "android")]
        return Err("Sync sessions must be started from the desktop.".into());

        #[cfg(not(target_os = "android"))]
        {
            let host_ip = active_local_ip()?;
            let listener = std::net::TcpListener::bind(SocketAddr::new(host_ip, 0))
                .map_err(|_| "A temporary sync listener could not be opened on this network.")?;
            listener
                .set_nonblocking(true)
                .map_err(|_| "The temporary sync listener could not be prepared.")?;
            let address = listener
                .local_addr()
                .map_err(|_| "The local sync address could not be read.")?;
            let certificate = generate_simple_self_signed(vec!["etracker-sync.local".to_string()])
                .map_err(|_| "A temporary TLS certificate could not be created.")?;
            let certificate_der = certificate.cert.der().to_vec();
            let tls = RustlsConfig::from_der(
                vec![certificate_der.clone()],
                certificate.signing_key.serialize_der(),
            )
            .await
            .map_err(|_| "The temporary secure sync channel could not be prepared.")?;
            let (pairing, invite) =
                PairingSession::new(address.ip().to_string(), address.port(), &certificate_der)?;
            let session = Arc::new(Mutex::new(pairing));
            let endpoint = EndpointState {
                session: session.clone(),
                app,
            };
            let router = Router::new()
                .route("/v1/challenge", get(get_challenge))
                .route("/v1/inventory", post(post_inventory))
                .layer(DefaultBodyLimit::max(4096))
                .with_state(endpoint);
            let handle = axum_server::Handle::new();
            let expiry_handle = handle.clone();
            let server = axum_server::from_tcp_rustls(listener, tls)
                .map_err(|_| "The temporary sync listener could not start.")?
                .handle(handle.clone());
            let mut active = self
                .active
                .lock()
                .map_err(|_| "Sync session state is unavailable.")?;
            if let Some(old) = active.take() {
                old.handle.graceful_shutdown(Some(Duration::from_secs(1)));
            }
            tokio::spawn(async move {
                let _ = server.serve(router.into_make_service()).await;
            });
            tokio::spawn(async move {
                tokio::time::sleep(SESSION_LIFETIME).await;
                expiry_handle.graceful_shutdown(Some(Duration::from_secs(1)));
            });
            let invite_json = serde_json::to_string(&invite)
                .map_err(|_| "The pairing invite could not be prepared.")?;
            *active = Some(ActiveHost {
                invite_json: invite_json.clone(),
                expires: tokio::time::Instant::now() + SESSION_LIFETIME,
                handle,
            });
            Ok(invite_json)
        }
    }

    pub fn status(&self) -> Result<SyncHostStatus, String> {
        let active = self
            .active
            .lock()
            .map_err(|_| "Sync session state is unavailable.")?;
        let Some(session) = active.as_ref() else {
            return Ok(SyncHostStatus {
                running: false,
                expired: false,
                invite_json: None,
            });
        };
        let expired = session.expires <= tokio::time::Instant::now();
        Ok(SyncHostStatus {
            running: !expired,
            expired,
            invite_json: (!expired).then(|| session.invite_json.clone()),
        })
    }

    pub fn stop(&self) -> Result<(), String> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| "Sync session state is unavailable.")?;
        if let Some(session) = active.take() {
            session
                .handle
                .graceful_shutdown(Some(Duration::from_secs(1)));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct WireChallenge {
    session_id: Uuid,
    nonce: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SyncJoinResult {
    pub local_inventory: SyncInventory,
    pub peer_inventory: SyncInventory,
}

pub async fn join_session(
    invite_json: &str,
    database: &Database,
) -> Result<SyncJoinResult, String> {
    let invite: PairingInvite = serde_json::from_str(invite_json)
        .map_err(|_| "The scanned sync invitation is not valid.")?;
    if invite.protocol_version != PROTOCOL_VERSION
        || invite.port == 0
        || invite.expires_in_seconds == 0
    {
        return Err("The invitation uses an unsupported sync protocol or has expired.".into());
    }
    let session_id =
        Uuid::parse_str(&invite.session_id).map_err(|_| "The sync invitation is invalid.")?;
    let ip: IpAddr = invite
        .host
        .parse()
        .map_err(|_| "The invitation does not contain a local network address.")?;
    let local_address = match ip {
        IpAddr::V4(address) => address.is_private() || address.is_link_local(),
        IpAddr::V6(address) => address.is_unique_local() || address.is_unicast_link_local(),
    };
    if !local_address || invite.certificate_sha256.len() != 64 {
        return Err("Sync invitations must point to a private local network address.".into());
    }
    let mut secret: [u8; 32] = URL_SAFE_NO_PAD
        .decode(&invite.pairing_secret)
        .map_err(|_| "The pairing secret is invalid.")?
        .try_into()
        .map_err(|_| "The pairing secret is invalid.")?;
    let address = SocketAddr::new(ip, invite.port);
    let origin = format!("https://{address}");
    let client = Client::builder()
        .danger_accept_invalid_certs(true)
        .tls_info(true)
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|_| "A secure sync connection could not be prepared.")?;
    let challenge_response = client
        .get(format!("{origin}/v1/challenge"))
        .query(&[("session_id", session_id.to_string())])
        .send()
        .await
        .map_err(|_| "The PC sync session could not be reached on this Wi-Fi network.")?;
    verify_certificate_pin(&challenge_response, &invite.certificate_sha256)?;
    if !challenge_response.status().is_success() {
        return Err("The PC sync session has expired or is unavailable.".into());
    }
    let challenge: WireChallenge = challenge_response
        .json()
        .await
        .map_err(|_| "The PC returned an invalid sync challenge.")?;
    if challenge.session_id != session_id {
        return Err("The PC returned a challenge for a different sync session.".into());
    }
    let server_nonce = decode_nonce(&challenge.nonce)?;
    let mut client_nonce = [0u8; 32];
    getrandom::fill(&mut client_nonce)
        .map_err(|_| "A secure phone challenge could not be created.")?;
    let proof = make_auth_proof(&secret, session_id, &server_nonce, &client_nonce)?;
    let local_inventory = local_inventory(database)?;
    let request = InventoryRequest {
        session_id,
        server_nonce: challenge.nonce,
        client_nonce: URL_SAFE_NO_PAD.encode(client_nonce),
        proof: URL_SAFE_NO_PAD.encode(proof),
        inventory: local_inventory.clone(),
    };
    let preview_response = client
        .post(format!("{origin}/v1/inventory"))
        .json(&request)
        .send()
        .await
        .map_err(|_| "The PC disconnected before the inventory preview completed.")?;
    verify_certificate_pin(&preview_response, &invite.certificate_sha256)?;
    if !preview_response.status().is_success() {
        return Err("The PC rejected the sync invitation or protocol version.".into());
    }
    let peer: SyncPeerPreview = preview_response
        .json()
        .await
        .map_err(|_| "The PC returned an invalid inventory preview.")?;
    secret.zeroize();
    if peer.protocol_version != PROTOCOL_VERSION || peer.session_id != session_id.to_string() {
        return Err("The PC uses an incompatible sync protocol.".into());
    }
    Ok(SyncJoinResult {
        local_inventory,
        peer_inventory: peer.inventory,
    })
}

fn verify_certificate_pin(response: &Response, expected_hex: &str) -> Result<(), String> {
    let info = response
        .extensions()
        .get::<TlsInfo>()
        .ok_or("The secure connection did not provide its peer certificate.")?;
    let certificate = info
        .peer_certificate()
        .ok_or("The secure connection did not provide its peer certificate.")?;
    let actual = Sha256::digest(certificate)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    if !actual.eq_ignore_ascii_case(expected_hex) {
        return Err(
            "The PC certificate does not match the fingerprint in the sync invitation.".into(),
        );
    }
    Ok(())
}

fn decode_nonce(encoded: &str) -> Result<[u8; 32], String> {
    URL_SAFE_NO_PAD
        .decode(encoded)
        .map_err(|_| "The sync challenge is invalid.".to_string())?
        .try_into()
        .map_err(|_| "The sync challenge is invalid.".into())
}

pub fn make_auth_proof(
    secret: &[u8; 32],
    session_id: Uuid,
    server_nonce: &[u8; 32],
    client_nonce: &[u8; 32],
) -> Result<Vec<u8>, String> {
    let mut mac =
        HmacSha256::new_from_slice(secret).map_err(|_| "The pairing secret is invalid.")?;
    mac.update(AUTH_CONTEXT);
    mac.update(session_id.as_bytes());
    mac.update(server_nonce);
    mac.update(client_nonce);
    Ok(mac.finalize().into_bytes().to_vec())
}

fn active_local_ip() -> Result<IpAddr, String> {
    let socket = UdpSocket::bind("0.0.0.0:0")
        .map_err(|_| "The local Wi-Fi address could not be selected.")?;
    socket
        .connect("192.0.2.1:9")
        .map_err(|_| "Connect the PC to the same Wi-Fi network as the phone.")?;
    let ip = socket
        .local_addr()
        .map_err(|_| "The local Wi-Fi address could not be read.")?
        .ip();
    match ip {
        IpAddr::V4(address) if address.is_private() => Ok(ip),
        IpAddr::V6(address) if address.is_unique_local() || address.is_unicast_link_local() => {
            Ok(ip)
        }
        _ => Err("The selected network did not provide a private local address.".into()),
    }
}

async fn get_challenge(
    State(state): State<EndpointState>,
    Query(query): Query<ChallengeQuery>,
) -> Result<Json<ChallengeResponse>, StatusCode> {
    let id = Uuid::parse_str(&query.session_id).map_err(|_| StatusCode::BAD_REQUEST)?;
    let mut session = state
        .session
        .lock()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let nonce = session.challenge(id).map_err(|_| StatusCode::GONE)?;
    Ok(Json(ChallengeResponse {
        session_id: id.to_string(),
        nonce: URL_SAFE_NO_PAD.encode(nonce),
    }))
}

async fn post_inventory(
    State(state): State<EndpointState>,
    Json(request): Json<InventoryRequest>,
) -> Result<Json<SyncPeerPreview>, StatusCode> {
    {
        let mut session = state
            .session
            .lock()
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        session
            .authenticate(&request)
            .map_err(|_| StatusCode::UNAUTHORIZED)?;
    }
    let inventory = local_inventory(state.app.state::<Database>().inner())
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    Ok(Json(SyncPeerPreview {
        protocol_version: PROTOCOL_VERSION,
        session_id: request.session_id.to_string(),
        inventory,
    }))
}

/// A metadata-only summary for first-pair review. It deliberately excludes
/// record names, identifiers, balances, dates, descriptions, and file contents.
pub fn local_inventory(database: &Database) -> Result<SyncInventory, String> {
    let connection = database
        .connection()
        .lock()
        .map_err(|_| "Database unavailable")?;

    fn count(connection: &rusqlite::Connection, query: &str) -> Result<u64, String> {
        let count: i64 = connection
            .query_row(query, [], |row| row.get(0))
            .map_err(|error| format!("Sync inventory could not be read: {error}"))?;
        u64::try_from(count)
            .map_err(|_| "Sync inventory count is outside the supported range.".into())
    }

    Ok(SyncInventory {
        protocol_version: PROTOCOL_VERSION,
        accounts: count(&connection, "SELECT COUNT(*) FROM accounts")?,
        categories: count(&connection, "SELECT COUNT(*) FROM categories")?,
        transactions: count(&connection, "SELECT COUNT(*) FROM financial_transactions")?,
        budget_templates: count(&connection, "SELECT COUNT(*) FROM budget_templates")?,
        budget_periods: count(&connection, "SELECT COUNT(*) FROM budget_periods")?,
        savings_goals: count(&connection, "SELECT COUNT(*) FROM savings_goals")?,
        subscriptions: count(&connection, "SELECT COUNT(*) FROM subscriptions")?,
        completed_imports: count(
            &connection,
            "SELECT COUNT(*) FROM import_batches WHERE status='finalized'",
        )?,
    })
}
