import { useCallback, useEffect, useRef, useState } from "react";
import { getAnalyticsCategoryTransactions, getAnalyticsSummary, type AnalyticsCategory, type AnalyticsCategoryTransaction, type AnalyticsSummary } from "./api/analytics";
import { serializeCsv } from "./csv";
import { AccountActivityChart, DailyTrendChart, ExpenseCategoryDonut } from "./AnalyticsCharts";
import { formatMoney as formatCurrency } from "../../shared/formatMoney";
import { confirmAction } from "../../shared/confirmAction";
import { deleteSavedAnalyticsReport, listSavedAnalyticsReports, saveAnalyticsReport, type SavedAnalyticsReport } from "./api/savedReports";
import { saveTextFile } from "../../shared/saveTextFile";
import { EmptyState } from "../../shared/ui/EmptyState";
import { MetricCard } from "../../shared/ui/MetricCard";

const today = new Date().toISOString().slice(0, 10);
const yearAgo = new Date(new Date().setMonth(new Date().getMonth() - 11)).toISOString().slice(0, 7) + "-01";
const money = (minor: number, currency: string) => formatCurrency(minor, currency, { maximumFractionDigits: 2 });
const dateOnly = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
function fillDailyRange(from: string, to: string, points: AnalyticsSummary["trends"]) {
  const start = new Date(`${from}T00:00:00`), end = new Date(`${to}T00:00:00`);
  const days = Math.round((end.getTime() - start.getTime()) / 86400000);
  if (!from || !to || !Number.isFinite(days) || days < 0 || days > 365) return [];
  const byDay = new Map(points.map((point) => [point.period, point]));
  return Array.from({ length: days + 1 }, (_, index) => {
    const day = new Date(start); day.setDate(start.getDate() + index);
    const key = dateOnly(day);
    return byDay.get(key) ?? { period: key, income_minor: 0, expense_minor: 0, refund_minor: 0 };
  });
}
export default function AnalyticsPage() {
  const [from, setFrom] = useState(yearAgo);
  const [to, setTo] = useState(today);
  const [accountId, setAccountId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [currencyCode, setCurrencyCode] = useState("");
  const [periodPreset, setPeriodPreset] = useState<"30d" | "6m" | "12m" | "custom">("12m");
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<AnalyticsCategory | null>(null);
  const [categoryTransactions, setCategoryTransactions] = useState<AnalyticsCategoryTransaction[]>([]);
  const [categoryTransactionsTotal, setCategoryTransactionsTotal] = useState(0);
  const [categoryTransactionsOffset, setCategoryTransactionsOffset] = useState(0);
  const [categoryTransactionsBusy, setCategoryTransactionsBusy] = useState(false);
  const [categoryTransactionsError, setCategoryTransactionsError] = useState("");
  const categoryRequestId = useRef(0);
  const [comparePrevious, setComparePrevious] = useState(false);
  const [comparison, setComparison] = useState<AnalyticsSummary | null>(null);
  const [comparisonError, setComparisonError] = useState("");
  const [savedReports, setSavedReports] = useState<SavedAnalyticsReport[]>([]);
  const [selectedSavedReportId, setSelectedSavedReportId] = useState("");
  const [savedReportName, setSavedReportName] = useState("");
  const [showSaveReport, setShowSaveReport] = useState(false);
  const [savedReportError, setSavedReportError] = useState("");
  const [savedReportBusy, setSavedReportBusy] = useState(false);
  const [scenarioIncome, setScenarioIncome] = useState("");
  const [scenarioExpenseReduction, setScenarioExpenseReduction] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMessage, setExportMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const result = await getAnalyticsSummary({ from, to, accountId, categoryId, currencyCode });
      setData(result);
      if (!currencyCode && result.currencies.length) setCurrencyCode(result.currencies[0]);
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }, [from, to, accountId, categoryId, currencyCode]);
  useEffect(() => {
    categoryRequestId.current += 1;
    setSelectedCategory(null);
    setCategoryTransactions([]);
    setCategoryTransactionsTotal(0);
    setCategoryTransactionsOffset(0);
    setCategoryTransactionsError("");
  }, [from, to, accountId, categoryId, currencyCode]);
  async function loadCategoryTransactions(category: AnalyticsCategory, offset: number) {
    const requestId = ++categoryRequestId.current;
    setCategoryTransactionsBusy(true);
    setCategoryTransactionsError("");
    try {
      const result = await getAnalyticsCategoryTransactions({
        from,
        to,
        accountId,
        categoryId: category.category_id,
        currencyCode,
        offset,
        limit: 50,
      });
      if (requestId !== categoryRequestId.current) return;
      setCategoryTransactions((current) => offset === 0 ? result.items : [...current, ...result.items]);
      setCategoryTransactionsTotal(result.total);
      setCategoryTransactionsOffset(offset + result.items.length);
    } catch {
      if (requestId === categoryRequestId.current) setCategoryTransactionsError("Transactions for this category could not be loaded.");
    } finally {
      if (requestId === categoryRequestId.current) setCategoryTransactionsBusy(false);
    }
  }
  function closeCategoryTransactions() {
    categoryRequestId.current += 1;
    setSelectedCategory(null);
    setCategoryTransactionsBusy(false);
  }
  function openCategoryTransactions(category: AnalyticsCategory) {
    setSelectedCategory(category);
    setCategoryTransactions([]);
    setCategoryTransactionsOffset(0);
    setCategoryTransactionsTotal(0);
    void loadCategoryTransactions(category, 0);
  }
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    let active = true;
    listSavedAnalyticsReports().then((reports) => { if (active) setSavedReports(reports); })
      .catch(() => { if (active) setSavedReportError("Saved reports could not be loaded."); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!comparePrevious) { setComparison(null); setComparisonError(""); return; }
    let active = true;
    setComparison(null);
    const start = new Date(`${from}T00:00:00`); const end = new Date(`${to}T00:00:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) { setComparisonError("Choose a valid report range before comparing."); return () => { active = false; }; }
    const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
    const priorEnd = new Date(start); priorEnd.setDate(priorEnd.getDate() - 1);
    const priorStart = new Date(priorEnd); priorStart.setDate(priorStart.getDate() - days + 1);
    setComparisonError("");
    getAnalyticsSummary({ from: dateOnly(priorStart), to: dateOnly(priorEnd), accountId, categoryId, currencyCode })
      .then((result) => { if (active) setComparison(result); }).catch(() => { if (active) setComparisonError("The previous period could not be loaded."); });
    return () => { active = false; };
  }, [comparePrevious, from, to, accountId, categoryId, currencyCode]);
  function choosePeriod(preset: "30d" | "6m" | "12m") {
    const end = new Date();
    const start = new Date(end);
    if (preset === "30d") start.setDate(start.getDate() - 29);
    else {
      start.setDate(1);
      start.setMonth(start.getMonth() - (preset === "6m" ? 5 : 11));
    }
    setFrom(dateOnly(start));
    setTo(dateOnly(end));
    setPeriodPreset(preset);
  }
  function applySavedReport(report: SavedAnalyticsReport) {
    setFrom(report.from_date ?? "");
    setTo(report.to_date ?? "");
    setAccountId(report.account_id ?? "");
    setCategoryId(report.category_id ?? "");
    setCurrencyCode(report.currency_code ?? "");
    setPeriodPreset("custom");
    setSelectedSavedReportId(report.id);
  }
  async function createSavedReport() {
    setSavedReportBusy(true); setSavedReportError("");
    try {
      const saved = await saveAnalyticsReport({ name: savedReportName, from_date: from || null, to_date: to || null, account_id: accountId || null, category_id: categoryId || null, currency_code: currencyCode || null });
      setSavedReports((current) => [saved, ...current]); setSelectedSavedReportId(saved.id); setSavedReportName(""); setShowSaveReport(false);
    } catch (error) { setSavedReportError(typeof error === "string" ? error : "The report could not be saved. Check the name and filters."); }
    finally { setSavedReportBusy(false); }
  }
  async function removeSavedReport() {
    const report = savedReports.find((item) => item.id === selectedSavedReportId);
    if (!report || !(await confirmAction(`Delete the saved report “${report.name}”?`))) return;
    setSavedReportBusy(true); setSavedReportError("");
    try { const deleted = await deleteSavedAnalyticsReport(report.id); if (!deleted) throw new Error("Saved report no longer exists."); setSavedReports((current) => current.filter((item) => item.id !== report.id)); setSelectedSavedReportId(""); }
    catch { setSavedReportError("The saved report could not be deleted."); }
    finally { setSavedReportBusy(false); }
  }
  const currency = currencyCode || data?.currencies[0] || "KES";
  const dailyPoints = data ? fillDailyRange(from, to, data.daily_trends ?? []) : [];
  const comparisonMetrics = data && comparison ? [
    ["Income", data.total_income_minor, comparison.total_income_minor],
    ["Gross expenses", data.total_expense_minor, comparison.total_expense_minor],
    ["Net spending", data.total_net_spending_minor, comparison.total_net_spending_minor],
  ] as const : [];
  const comparisonRange = (() => {
    const start = new Date(`${from}T00:00:00`); const end = new Date(`${to}T00:00:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return "";
    const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
    const priorEnd = new Date(start); priorEnd.setDate(priorEnd.getDate() - 1);
    const priorStart = new Date(priorEnd); priorStart.setDate(priorStart.getDate() - days + 1);
    return `${dateOnly(priorStart)} – ${dateOnly(priorEnd)}`;
  })();
  const scenarioNet = data ? data.total_income_minor + data.total_refund_minor + Math.max(0, Math.round((Number(scenarioIncome) || 0) * 100)) - Math.max(0, data.total_expense_minor - Math.max(0, Math.round((Number(scenarioExpenseReduction) || 0) * 100))) : 0;
  const periodNet = data ? data.total_income_minor + data.total_refund_minor - data.total_expense_minor : 0;
  const scenarioChange = scenarioNet - periodNet;
  const scenarioPanel = <section className="workspace-panel rounded-xl p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="font-semibold">Try a change to this period</h2><p className="workspace-muted mt-1 max-w-2xl text-xs">See how extra income or lower costs would change your net for {from} to {to}. This is a temporary planning check; it does not change your ledger or budget.</p></div><div className="rounded-md bg-[var(--workspace-subtle-surface)] px-4 py-3"><span className="workspace-muted block text-xs">After your changes</span><strong className="text-lg tabular-nums">{money(scenarioNet,currency)}</strong></div></div><div className="mt-4 grid gap-3 sm:grid-cols-3"><div className="rounded-md border border-[var(--workspace-line)] p-3"><span className="workspace-muted block text-xs">Current net</span><strong className="mt-1 block tabular-nums">{money(periodNet,currency)}</strong></div><div className="rounded-md border border-[var(--workspace-line)] p-3"><span className="workspace-muted block text-xs">Change</span><strong className={`mt-1 block tabular-nums ${scenarioChange > 0 ? "text-emerald-800" : scenarioChange < 0 ? "text-rose-800" : ""}`}>{scenarioChange > 0 ? "+" : scenarioChange < 0 ? "−" : ""}{money(Math.abs(scenarioChange),currency)}</strong></div><div className="rounded-md border border-[var(--workspace-line)] p-3"><span className="workspace-muted block text-xs">New net</span><strong className="mt-1 block tabular-nums">{money(scenarioNet,currency)}</strong></div></div><div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold text-slate-600">Extra income for the period<input aria-label="Additional simulated income" type="number" min="0" step="0.01" value={scenarioIncome} onChange={(e) => setScenarioIncome(e.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm" /></label><label className="text-xs font-semibold text-slate-600">Costs reduced for the period<input aria-label="Simulated expense reduction" type="number" min="0" step="0.01" value={scenarioExpenseReduction} onChange={(e) => setScenarioExpenseReduction(e.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm" /></label></div></section>;
  const exportCsv = async () => {
    if (!data) return;
    setExportBusy(true); setExportMessage(""); setError("");
    const rows = [["section","period_or_name","type","amount_minor","currency"], ...data.trends.map((x) => ["trend",x.period,"income",String(x.income_minor),currency]), ...data.trends.map((x) => ["trend",x.period,"expense",String(x.expense_minor),currency]), ...data.trends.map((x) => ["trend",x.period,"refund",String(x.refund_minor),currency]), ...data.category_breakdown.map((x) => ["category",x.name,x.transaction_type,String(x.amount_minor),currency]), ...data.account_comparison.flatMap((x) => [["account",x.name,"income",String(x.income_minor),currency],["account",x.name,"expense",String(x.expense_minor),currency],["account",x.name,"refund",String(x.refund_minor),currency]]), ...data.recurring_expenses.map((x) => ["recurring",x.name,x.transaction_type,String(x.amount_minor),currency]), ...data.unusual_expenses.map((x) => ["unusual",x.occurred_at.slice(0,10),x.category_name,String(x.amount_minor),currency]), ...data.budget_performance.flatMap((x) => [["budget",x.name,"planned expense",String(x.planned_expense_minor),currency],["budget",x.name,"actual expense",String(x.actual_expense_minor),currency],["budget",x.name,"planned savings",String(x.planned_savings_minor),currency],["budget",x.name,"actual savings",String(x.actual_savings_minor),currency]]), ...data.savings_progress.map((x) => ["savings",x.name,"contributed",String(x.contributed_minor),currency])];
    const csv = serializeCsv(rows, [1, 2]);
    try {
      const result = await saveTextFile(csv, `etracker-analytics-${today}.csv`, "CSV spreadsheet", "csv");
      setExportMessage(result === "saved" ? "Analytics CSV saved." : "CSV export cancelled; no file was written.");
    } catch { setError("Analytics CSV could not be saved. Check the selected location and try again."); }
    finally { setExportBusy(false); }
  };
  return <section className="analytics-screen space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-4"><div><p className="workspace-accent font-mono text-xs font-semibold uppercase tracking-[0.1em]">Ledger / Insights / Analytics &amp; Reporting</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Financial Analytics &amp; Ledger Intelligence</h1><p className="workspace-muted mt-2 text-sm">Historical posted activity for the selected period. Transfers and reversed or voided entries are excluded.</p></div><button type="button" onClick={() => void exportCsv()} disabled={!data || busy || exportBusy} className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{exportBusy ? "Saving CSV…" : "Export statement CSV"}</button></header>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Report period">
        {([ ["30d", "30 days"], ["6m", "6 months"], ["12m", "12 months"], ["custom", "Custom range"] ] as const).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={periodPreset === value} onClick={() => value === "custom" ? setPeriodPreset("custom") : choosePeriod(value)} className={`rounded-sm border px-3 py-2 text-xs font-semibold ${periodPreset === value ? "border-violet-300 bg-violet-50 text-violet-800" : "border-slate-200 bg-white text-slate-600"}`}>{label}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3"><button type="button" aria-pressed={comparePrevious} onClick={() => setComparePrevious((value) => !value)} className={`rounded-md border px-3 py-2 text-xs font-semibold ${comparePrevious ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-white text-slate-600"}`}>Compare previous period</button><p className="workspace-muted font-mono text-xs tabular-nums">{from} – {to}</p></div>
    </div>
    <div className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3">
      <label className="min-w-56 flex-1 text-xs font-semibold text-slate-600">Saved report<select aria-label="Saved report" value={selectedSavedReportId} disabled={savedReportBusy} onChange={(event) => { const id = event.target.value; setSelectedSavedReportId(id); const report = savedReports.find((item) => item.id === id); if (report) applySavedReport(report); }} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"><option value="">Choose a saved report</option>{savedReports.map((report) => <option key={report.id} value={report.id}>{report.name}</option>)}</select></label>
      <button type="button" disabled={!data || savedReportBusy} onClick={() => { setShowSaveReport((value) => !value); setSavedReportError(""); }} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium disabled:opacity-50">Save current report</button>
      {selectedSavedReportId && <button type="button" disabled={savedReportBusy} onClick={() => void removeSavedReport()} className="rounded-md border border-rose-200 px-3 py-2 text-sm font-medium text-rose-800 disabled:opacity-50">Delete saved report</button>}
      {showSaveReport && <form className="flex w-full flex-wrap items-end gap-2 border-t border-slate-100 pt-3" onSubmit={(event) => { event.preventDefault(); void createSavedReport(); }}><label className="min-w-56 flex-1 text-xs font-semibold text-slate-600">Report name<input aria-label="Report name" maxLength={64} required value={savedReportName} onChange={(event) => setSavedReportName(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" /></label><button type="submit" disabled={savedReportBusy || !savedReportName.trim()} className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{savedReportBusy ? "Saving…" : "Save report"}</button><button type="button" onClick={() => setShowSaveReport(false)} className="rounded-md border border-slate-300 px-3 py-2 text-sm">Cancel</button></form>}
      {savedReportError && <p role="alert" className="w-full text-sm text-rose-700">{savedReportError}</p>}
    </div>
    <div className="analytics-filters grid gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="text-xs font-semibold text-slate-600">From<input aria-label="From date" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPeriodPreset("custom"); }} className="mt-1 block w-full rounded-md border border-slate-300 px-2 py-2 text-sm" /></label>
      <label className="text-xs font-semibold text-slate-600">To<input aria-label="To date" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPeriodPreset("custom"); }} className="mt-1 block w-full rounded-md border border-slate-300 px-2 py-2 text-sm" /></label>
      <label className="text-xs font-semibold text-slate-600">Account<select aria-label="Account" value={accountId} onChange={(e) => setAccountId(e.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 px-2 py-2 text-sm"><option value="">All accounts</option>{data?.accounts.filter((a) => !a.currency_code || a.currency_code === currency).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label className="text-xs font-semibold text-slate-600">Category<select aria-label="Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 px-2 py-2 text-sm"><option value="">All categories</option>{data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {exportMessage && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{exportMessage}</p>}
    {busy && !data ? <p className="text-sm text-slate-600">Loading analytics…</p> : data && <>
      <div role="group" aria-label="Period totals" className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3"><MetricCard label="Total income" value={money(data.total_income_minor,currency)} tone="positive" /><MetricCard label="Gross expenses" value={money(data.total_expense_minor,currency)} tone="negative" /><MetricCard label="Net spending" value={money(data.total_net_spending_minor,currency)} /></div>
      {comparePrevious && (comparisonError ? <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{comparisonError}</p> : comparison && <section aria-label="Comparison with previous period" className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-5"><div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-semibold">Change from previous period</h2><p className="workspace-muted text-xs">Previous range: {comparisonRange}</p></div><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{comparisonMetrics.map(([title, current, previous]) => { const delta = current - previous; return <div key={title} className="rounded-lg border border-emerald-100 bg-white p-3"><p className="text-xs text-slate-500">{title}</p><p className={`mt-1 font-semibold tabular-nums ${delta > 0 ? "text-amber-800" : delta < 0 ? "text-emerald-800" : "text-slate-700"}`}>{delta > 0 ? "+" : delta < 0 ? "−" : ""}{money(Math.abs(delta), currency)}</p><p className="mt-1 text-xs text-slate-500">Previous {money(previous, currency)}</p></div>; })}</div></section>)}
      <section className="workspace-panel rounded-xl p-5"><h2 className="text-lg font-semibold">Daily cash flow</h2><p className="workspace-muted mb-4 mt-1 text-xs">Daily income, gross expenses, refunds, net movement, and a 7-day average · {currency}</p><DailyTrendChart points={dailyPoints} currency={currency}/></section>
      <div className="analytics-report-grid grid gap-5 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold">Category breakdown</h2>
          <p className="mb-4 mt-1 text-xs text-slate-500">Expense mix by allocated amount · {currency}. Select a category to inspect its transactions.</p>
          <ExpenseCategoryDonut categories={data.category_breakdown} currency={currency} />
          <details className="mt-4">
            <summary className="cursor-pointer py-2 text-sm font-semibold">Browse categories · {data.category_breakdown.length}</summary>
            <ul className="divide-y border-y border-[var(--workspace-line)]">
            {data.category_breakdown.map((item, index) => <li key={`${item.category_id}-${item.transaction_type}-${index}`}>
              <button type="button" aria-label={`View transactions for ${item.name} (${item.transaction_type})`} onClick={() => openCategoryTransactions(item)} aria-expanded={selectedCategory?.category_id === item.category_id && selectedCategory?.transaction_type === item.transaction_type} className="flex w-full items-center justify-between gap-3 py-2 text-left text-sm hover:bg-[var(--workspace-subtle-surface)]">
                <span>{item.name}<span className="workspace-muted ml-2 text-xs capitalize">{item.transaction_type}</span></span>
                <span className="flex items-center gap-2"><strong>{money(item.amount_minor, currency)}</strong><span className="workspace-accent text-xs">View</span></span>
              </button>
            </li>)}
            </ul>
          {selectedCategory && <section aria-label={`Transactions for ${selectedCategory.name}`} className="mt-4 rounded-lg border border-[var(--workspace-line)] bg-[var(--workspace-subtle-surface)] p-3">
            <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">Transactions for {selectedCategory.name}</h3><button type="button" onClick={closeCategoryTransactions} className="text-xs font-medium underline">Close</button></div>
            {categoryTransactionsBusy && categoryTransactions.length === 0 && <p role="status" className="workspace-muted mt-3 text-sm">Loading category transactions…</p>}
            {categoryTransactionsError && <p role="alert" className="mt-3 text-sm text-rose-700">{categoryTransactionsError}</p>}
            {categoryTransactions.length > 0 && <ul className="mt-2 divide-y divide-[var(--workspace-line)]">
              {categoryTransactions.map((transaction) => <li key={transaction.transaction_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <span className="workspace-muted shrink-0">{transaction.occurred_at.slice(0, 10)} · {transaction.account_name}</span>
                <span className="min-w-32 flex-1 break-words">{transaction.description || "No description"}<span className="workspace-muted ml-2 text-xs capitalize">{transaction.transaction_type}</span></span>
                <strong className="tabular-nums">{money(transaction.amount_minor, transaction.currency_code)}</strong>
              </li>)}
            </ul>}
            {!categoryTransactionsBusy && !categoryTransactionsError && categoryTransactions.length === 0 && <p className="workspace-muted mt-3 text-sm">No transactions match this category in the selected report range.</p>}
            {categoryTransactions.length < categoryTransactionsTotal && <button type="button" disabled={categoryTransactionsBusy} onClick={() => void loadCategoryTransactions(selectedCategory, categoryTransactionsOffset)} className="mt-3 rounded-md border border-[var(--workspace-line)] px-3 py-1.5 text-sm font-medium disabled:opacity-50">{categoryTransactionsBusy ? "Loading…" : `Load more (${categoryTransactionsTotal - categoryTransactions.length} remaining)`}</button>}
          </section>}
          </details>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="text-lg font-semibold">Cash flow by account</h2><p className="mb-4 mt-1 text-xs text-slate-500">Posted income, gross expenses and refunds · {currency}</p><AccountActivityChart accounts={data.account_comparison} currency={currency} /></section>
        <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Repeated expense descriptions</h2><p className="mb-4 mt-1 text-xs text-slate-500">Same description appears at least three times · {currency}</p>{data.recurring_expenses.length ? <div className="space-y-3">{data.recurring_expenses.map((item) => <div key={item.name} className="flex justify-between gap-3 text-sm"><span>{item.name}</span><strong>{money(item.amount_minor,currency)}</strong></div>)}</div> : <EmptyState className="rounded-lg bg-[var(--workspace-subtle-surface)] p-4">No repeated descriptions found in this range.</EmptyState>}</section>
        <details className="rounded-xl border border-slate-200 bg-white p-5"><summary className="cursor-pointer font-semibold">Spending well above recent average{data.unusual_expenses.length ? ` · ${data.unusual_expenses.length}` : ""}</summary><p className="mb-4 mt-2 text-xs text-slate-500">At least twice the six-month category average, with three earlier records. Review these entries; this is not a fraud judgment.</p>{data.unusual_expenses.length ? <div className="space-y-3">{data.unusual_expenses.map((item) => <div key={item.transaction_id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 text-sm"><span><strong>{item.description || item.category_name}</strong><span className="ml-2 text-xs text-slate-500">{item.occurred_at.slice(0,10)} · {item.category_name}</span><span className="block text-xs text-slate-500">Average {money(item.recent_average_minor,currency)} across {item.comparison_count} earlier entries</span></span><strong className="text-amber-800">{money(item.amount_minor,currency)}</strong></div>)}</div> : <EmptyState className="rounded-lg bg-[var(--workspace-subtle-surface)] p-4">No entries meet this review threshold for the selected range.</EmptyState>}</details>
        <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Budget performance</h2><p className="mb-4 mt-1 text-xs text-slate-500">Stored monthly plans compared with posted activity · {currency}</p>{data.budget_performance.length ? <div className="space-y-4">{data.budget_performance.map((budget) => <div key={budget.budget_id} className="border-b border-slate-100 pb-3"><div className="flex justify-between gap-3"><strong>{budget.name}</strong><span className="text-xs text-slate-500">{budget.starts_on}–{budget.ends_on}</span></div><div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-600"><span>Income · plan {money(budget.planned_income_minor,currency)} / actual {money(budget.actual_income_minor,currency)}</span><span>Expenses · plan {money(budget.planned_expense_minor,currency)} / actual {money(budget.actual_expense_minor,currency)}</span><span>Savings · plan {money(budget.planned_savings_minor,currency)} / actual {money(budget.actual_savings_minor,currency)}</span></div></div>)}</div> : <EmptyState className="rounded-lg bg-[var(--workspace-subtle-surface)] p-4">No budget periods overlap this report range.</EmptyState>}</section>
        <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Savings progress</h2><p className="mb-4 mt-1 text-xs text-slate-500">Contributions recorded in this report range · {currency}</p>{data.savings_progress.length ? <div className="space-y-4">{data.savings_progress.map((goal) => <div key={goal.goal_id}><div className="flex justify-between gap-3 text-sm"><strong>{goal.name}</strong><span>{money(goal.contributed_minor,currency)} / {money(goal.target_amount_minor,currency)}</span></div><div className="mt-2 h-2 overflow-hidden rounded bg-slate-100"><div className="h-full rounded bg-emerald-600" style={{ width: `${Math.min(100,goal.contributed_minor/goal.target_amount_minor*100)}%` }} /></div></div>)}</div> : <EmptyState className="rounded-lg bg-[var(--workspace-subtle-surface)] p-4">No savings contributions match these filters.</EmptyState>}</section>
      </div>
      {scenarioPanel}
    </>}
  </section>;
}
