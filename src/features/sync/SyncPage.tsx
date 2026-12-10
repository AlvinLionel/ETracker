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

export default function SyncPage() {
  const [inventory, setInventory] = useState<SyncInventory | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      setInventory(await invoke<SyncInventory>("get_sync_inventory"));
    } catch {
      setError("This device’s sync inventory could not be read.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void refresh(); }, []);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="System / Local network" title="Device sync" description="Prepare to compare this device’s financial history with your PC over the same Wi-Fi network." />
      <section className="workspace-panel rounded-xl border border-amber-200 bg-amber-50/60 p-5" aria-live="polite">
        <h2 className="font-semibold text-amber-950">Pairing and transfer are the next implementation step</h2>
        <p className="mt-1 text-sm text-amber-900">This screen reads only local record counts. It does not connect to another device, send financial data, or change your ledger.</p>
      </section>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {loading && <p role="status" className="workspace-muted text-sm">Reading local inventory…</p>}
      {!loading && inventory && <>
        <section aria-label="Local sync inventory" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard label="Accounts" value={String(inventory.accounts)} />
          <MetricCard label="Categories" value={String(inventory.categories)} />
          <MetricCard label="Transactions" value={String(inventory.transactions)} />
          <MetricCard label="Budget templates" value={String(inventory.budget_templates)} />
          <MetricCard label="Monthly budgets" value={String(inventory.budget_periods)} />
          <MetricCard label="Savings goals" value={String(inventory.savings_goals)} />
          <MetricCard label="Subscriptions" value={String(inventory.subscriptions)} />
          <MetricCard label="Completed imports" value={String(inventory.completed_imports)} />
        </section>
        <p className="workspace-muted text-xs">Sync protocol version {inventory.protocol_version} · Counts only; names, balances, and transaction details stay on this device.</p>
      </>}
      {!loading && !inventory && !error && <EmptyState>Sync inventory is unavailable.</EmptyState>}
      <div><button type="button" onClick={() => void refresh()} disabled={loading} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50">Refresh inventory</button></div>
    </div>
  );
}
