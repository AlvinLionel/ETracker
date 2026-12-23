import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { EmptyState } from "../../shared/ui/EmptyState";
import { MetricCard } from "../../shared/ui/MetricCard";
import { PageHeader } from "../../shared/ui/PageHeader";

type SyncInventory = {
  protocol_version: number;
  accounts: number;
  categories: number;
  transactions: number;
  budget_templates: number;
  budget_periods: number;
  savings_goals: number;
  subscriptions: number;
  completed_imports: number;
};
type SyncHostStatus = { running: boolean; expired: boolean; invite_json: string | null };
type SyncJoinResult = { local_inventory: SyncInventory; peer_inventory: SyncInventory };

const inventoryItems: [keyof SyncInventory, string][] = [
  ["accounts", "Accounts"], ["categories", "Categories"], ["transactions", "Transactions"],
  ["budget_templates", "Budget templates"], ["budget_periods", "Monthly budgets"],
  ["savings_goals", "Savings goals"], ["subscriptions", "Subscriptions"], ["completed_imports", "Completed imports"],
];

export default function SyncPage() {
  const isAndroid = useMemo(() => /Android/i.test(navigator.userAgent), []);
  const [inventory, setInventory] = useState<SyncInventory | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [host, setHost] = useState<SyncHostStatus>({ running: false, expired: false, invite_json: null });
  const [inviteQr, setInviteQr] = useState("");
  const [joined, setJoined] = useState<SyncJoinResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      setInventory(await invoke<SyncInventory>("get_sync_inventory"));
      const status = await invoke<SyncHostStatus>("get_sync_host_status");
      setHost(status);
      if (status.invite_json && !isAndroid) {
        const QRCode = (await import("qrcode")).default;
        setInviteQr(await QRCode.toDataURL(status.invite_json, { errorCorrectionLevel: "M", margin: 2, width: 320 }));
      } else {
        setInviteQr("");
      }
    } catch {
      setError("This device’s sync inventory could not be read.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void refresh(); }, []);

  async function startHost() {
    setBusy(true); setError(""); setNotice("");
    try {
      const invite_json = await invoke<string>("start_sync_host");
      setHost({ running: true, expired: false, invite_json });
      const QRCode = (await import("qrcode")).default;
      setInviteQr(await QRCode.toDataURL(invite_json, { errorCorrectionLevel: "M", margin: 2, width: 320 }));
      setNotice("The PC sync session is open for three minutes. Scan this QR code with ETracker on your Android phone.");
    } catch (cause) {
      setError(typeof cause === "string" ? cause : "The PC sync session could not be started.");
    } finally { setBusy(false); }
  }

  async function stopHost() {
    setBusy(true); setError(""); setNotice("");
    try {
      await invoke("stop_sync_host");
      setHost({ running: false, expired: false, invite_json: null });
      setInviteQr("");
      setNotice("The PC sync session has been stopped.");
    } catch { setError("The PC sync session could not be stopped."); }
    finally { setBusy(false); }
  }

  async function joinSession(inviteJson: string) {
    setBusy(true); setError(""); setNotice(""); setJoined(null);
    try {
      const result = await invoke<SyncJoinResult>("join_sync_session", { inviteJson });
      setJoined(result);
      setNotice("Connected securely. This was a read-only inventory preview; no financial records changed.");
    } catch (cause) {
      setError(typeof cause === "string" ? cause : "The PC inventory could not be received.");
    } finally { setBusy(false); }
  }

  async function scanAndJoin() {
    setBusy(true); setError(""); setNotice("");
    try {
      const scanner = await import("@tauri-apps/plugin-barcode-scanner");
      const scanned = await scanner.scan({ formats: [scanner.Format.QRCode] });
      await joinSession(scanned.content);
    } catch (cause) {
      const message = typeof cause === "string" ? cause : "The QR code could not be scanned.";
      if (!/cancel/i.test(message)) setError(message);
    } finally { setBusy(false); }
  }

  function inventoryGrid(data: SyncInventory, label: string) {
    return <section aria-label={label} className="space-y-3"><h2 className="font-semibold">{label}</h2><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{inventoryItems.map(([key, title]) => <MetricCard key={key} label={title} value={String(data[key])} />)}</div></section>;
  }

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="System / Local network" title="Device sync" description={isAndroid ? "Scan the temporary QR invitation shown by your PC on the same Wi-Fi network." : "Host a temporary local session and let your Android phone scan its QR invitation."} />
      <section className="workspace-panel rounded-xl border border-amber-200 bg-amber-50/60 p-5" aria-live="polite">
        <h2 className="font-semibold text-amber-950">Pairing and inventory preview</h2>
        <p className="mt-1 text-sm text-amber-900">Android joins by scanning a temporary QR invitation from the PC. This implementation exchanges metadata counts only; it does not transfer financial records or change either ledger.</p>
      </section>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {loading && <p role="status" className="workspace-muted text-sm">Reading local inventory…</p>}
      {!loading && inventory && <>
        {inventoryGrid(inventory, "This device")}
        {joined && inventoryGrid(joined.peer_inventory, "PC inventory")}
        <p className="workspace-muted text-xs">Sync protocol version {inventory.protocol_version} · Inventory counts only; names, balances, and transaction details stay on each device.</p>
      </>}
      {!loading && !inventory && !error && <EmptyState>Sync inventory is unavailable.</EmptyState>}
      {!isAndroid && <section className="workspace-panel space-y-4 rounded-xl p-5">
        <div><h2 className="text-lg font-semibold">PC session</h2><p className="workspace-muted mt-1 text-sm">Start on Windows or Linux. The temporary certificate and one-use invitation expire together.</p></div>
        <div className="flex flex-wrap gap-2"><button type="button" onClick={() => void startHost()} disabled={busy || host.running} className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{host.running ? "Session running" : "Start PC session"}</button>{host.running && <button type="button" onClick={() => void stopHost()} disabled={busy} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50">Stop session</button>}<button type="button" onClick={() => void refresh()} disabled={loading || busy} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50">Refresh inventory</button></div>
        {host.running && host.invite_json && <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">{inviteQr ? <img src={inviteQr} alt="Temporary ETracker sync invitation QR code" className="h-48 w-48 rounded bg-white p-2"/> : <p role="alert" className="text-sm text-rose-700">The invitation QR code could not be prepared. Stop this session and start a new one.</p>}<div className="space-y-2"><p className="text-sm font-medium">Scan with ETracker on Android</p><p className="workspace-muted text-xs">This one-use invitation and its secure session expire after three minutes.</p></div></div>}
      </section>}
      {isAndroid && <section className="workspace-panel space-y-4 rounded-xl p-5">
        <div><h2 className="text-lg font-semibold">Join your PC</h2><p className="workspace-muted text-sm">Connect both devices to the same Wi-Fi. On your PC, start a sync session and scan its QR code here.</p></div>
        <button type="button" onClick={() => void scanAndJoin()} disabled={busy} className="rounded-md bg-violet-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Connecting…" : "Scan PC QR code"}</button>
      </section>}
    </div>
  );
}
