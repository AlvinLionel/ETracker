import { useEffect, useState } from "react";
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
  const [inventory, setInventory] = useState<SyncInventory | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [host, setHost] = useState<SyncHostStatus>({ running: false, expired: false, invite_json: null });
  const [inviteInput, setInviteInput] = useState("");
  const [joined, setJoined] = useState<SyncJoinResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      setInventory(await invoke<SyncInventory>("get_sync_inventory"));
      setHost(await invoke<SyncHostStatus>("get_sync_host_status"));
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
      setNotice("The PC sync session is open for three minutes. Share the invite with your phone.");
    } catch (cause) {
      setError(typeof cause === "string" ? cause : "The PC sync session could not be started.");
    } finally { setBusy(false); }
  }

  async function stopHost() {
    setBusy(true); setError(""); setNotice("");
    try {
      await invoke("stop_sync_host");
      setHost({ running: false, expired: false, invite_json: null });
      setNotice("The PC sync session has been stopped.");
    } catch { setError("The PC sync session could not be stopped."); }
    finally { setBusy(false); }
  }

  async function joinSession() {
    if (!inviteInput.trim()) { setError("Paste the invite from the PC to continue."); return; }
    setBusy(true); setError(""); setNotice(""); setJoined(null);
    try {
      const result = await invoke<SyncJoinResult>("join_sync_session", { inviteJson: inviteInput.trim() });
      setJoined(result);
      setNotice("Connected securely. This was a read-only inventory preview; no financial records changed.");
    } catch (cause) {
      setError(typeof cause === "string" ? cause : "The PC inventory could not be received.");
    } finally { setBusy(false); }
  }

  async function copyInvite() {
    if (!host.invite_json) return;
    try { await navigator.clipboard.writeText(host.invite_json); setNotice("Temporary invite copied. It expires after three minutes and can be used once."); }
    catch { setError("The invite could not be copied. Select and copy the invite text below."); }
  }

  function inventoryGrid(data: SyncInventory, label: string) {
    return <section aria-label={label} className="space-y-3"><h2 className="font-semibold">{label}</h2><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{inventoryItems.map(([key, title]) => <MetricCard key={key} label={title} value={String(data[key])} />)}</div></section>;
  }

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="System / Local network" title="Device sync" description="Prepare to compare this device’s financial history with your PC over the same Wi-Fi network." />
      <section className="workspace-panel rounded-xl border border-amber-200 bg-amber-50/60 p-5" aria-live="polite">
        <h2 className="font-semibold text-amber-950">Read-only sync prototype</h2>
        <p className="mt-1 text-sm text-amber-900">The PC can host a three-minute, certificate-pinned local session. The phone can submit its record counts; this prototype does not send record details or change either ledger. For now, copy the temporary invite between devices.</p>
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
      <section className="workspace-panel space-y-4 rounded-xl p-5">
        <div><h2 className="text-lg font-semibold">PC session</h2><p className="workspace-muted mt-1 text-sm">Start on Windows or Linux. The temporary certificate and one-use invitation expire together.</p></div>
        <div className="flex flex-wrap gap-2"><button type="button" onClick={() => void startHost()} disabled={busy || host.running} className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{host.running ? "Session running" : "Start PC session"}</button>{host.running && <button type="button" onClick={() => void stopHost()} disabled={busy} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50">Stop session</button>}<button type="button" onClick={() => void refresh()} disabled={loading || busy} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50">Refresh inventory</button></div>
        {host.running && host.invite_json && <div className="space-y-2"><label htmlFor="sync-invite" className="text-sm font-medium">Temporary invite</label><textarea id="sync-invite" readOnly value={host.invite_json} rows={4} className="block w-full rounded border border-slate-300 bg-slate-50 p-2 font-mono text-xs"/><button type="button" onClick={() => void copyInvite()} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold">Copy invite</button></div>}
      </section>
      <section className="workspace-panel space-y-4 rounded-xl p-5">
        <div><h2 className="text-lg font-semibold">Join from Android</h2><p className="workspace-muted mt-1 text-sm">Connect both devices to the same Wi-Fi, then paste the temporary invite from the PC.</p></div>
        <label htmlFor="sync-join-invite" className="text-sm font-medium">PC invite</label><textarea id="sync-join-invite" value={inviteInput} onChange={event => setInviteInput(event.target.value)} rows={4} placeholder="Paste the copied invite JSON" className="block w-full rounded border border-slate-300 p-2 font-mono text-xs"/>
        <button type="button" onClick={() => void joinSession()} disabled={busy} className="rounded-md bg-violet-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Connecting…" : "Connect and preview counts"}</button>
      </section>
    </div>
  );
}
