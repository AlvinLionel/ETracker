import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listActiveAccounts } from "../accounts/api/accounts";
import { listActiveCategories } from "../transactions/api/transactions";
import { formatMoney as formatCurrency } from "../../shared/formatMoney";
import { serializeCsv } from "../analytics/csv";
import { evaluateForecast, generateForecast, getForecastSchedule, listForecasts, setForecastSchedule, type ForecastSnapshot } from "./api/forecasting";
import { ForecastTrajectoryChart } from "./ForecastTrajectoryChart";
import { ForecastVerdict } from "./ForecastVerdict";
import { computeObservedRange, monthlyAdjustmentForGoal } from "./forecastInsights";
import { saveTextFile } from "../../shared/saveTextFile";

const HISTORY_MONTHS = 6;
const today = new Date().toISOString().slice(0, 10);
const money = (minor: number, currency: string) => formatCurrency(minor, currency, { maximumFractionDigits: 2 });
const monthEnded = (monthStart: string) => { const [year, month] = monthStart.split("-").map(Number); return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) <= today; };

export default function ForecastingPage({ navigate }: { navigate?: (page: string) => void } = {}) {
  const [forecasts, setForecasts] = useState<ForecastSnapshot[]>([]);
  const [currencies, setCurrencies] = useState<string[]>(["KES"]);
  const [incomeCategories, setIncomeCategories] = useState<{ id: string; name: string }[]>([]);
  const [expenseCategories, setExpenseCategories] = useState<{ id: string; name: string }[]>([]);
  const [incomeCategoryId, setIncomeCategoryId] = useState("");
  const [expenseCategoryId, setExpenseCategoryId] = useState("");
  const [currency, setCurrency] = useState("KES");
  const [months, setMonths] = useState(3);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [incomeDelta, setIncomeDelta] = useState(0);
  const [expenseDelta, setExpenseDelta] = useState(0);
  const [scenarioMode, setScenarioMode] = useState<"percentage" | "target">("percentage");
  const [goalBalance, setGoalBalance] = useState("");
  const [goalMonthStart, setGoalMonthStart] = useState("");
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [forecastLoadError, setForecastLoadError] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const refresh = useCallback(async () => {
    try {
      const saved = await listForecasts();
      setForecasts(saved);
      setForecastLoadError("");
      setSelectedSnapshotId((current) => current && saved.some((item) => item.id === current) ? current : null);
    } catch (reason) {
      setForecastLoadError(String(reason));
      setError(String(reason));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    void getForecastSchedule().then((schedule) => { setScheduleEnabled(schedule.enabled); setCurrency(schedule.currency_code); setMonths(schedule.period_months); }).catch((reason) => setError(String(reason)));
    void listActiveAccounts().then((accounts) => { const values = Array.from(new Set(accounts.map((account) => account.currency_code))); if (values.length) { setCurrencies(values); setCurrency((current) => values.includes(current) ? current : values[0]); } }).catch((reason) => setError(String(reason)));
    void Promise.all([listActiveCategories("income"), listActiveCategories("expense")]).then(([income, expense]) => {
      setIncomeCategories(income);
      setExpenseCategories(expense);
      setIncomeCategoryId(income[0]?.id ?? "");
      setExpenseCategoryId(expense[0]?.id ?? "");
    }).catch(() => setError("Categories could not be loaded."));
  }, [refresh]);
  const create = async () => { setBusy(true); setError(""); try { const id = await generateForecast({ currency_code: currency, period_months: months }); setSelectedSnapshotId(id); await refresh(); } catch (reason) { setError(String(reason)); } finally { setBusy(false); } };
  const evaluate = async (snapshotId: string, monthStart: string) => { setBusy(true); setError(""); try { await evaluateForecast(snapshotId, monthStart); await refresh(); } catch (reason) { setError(String(reason)); } finally { setBusy(false); } };
  const saveSchedule = async () => { setBusy(true); setError(""); try { const generated = await setForecastSchedule({ enabled: scheduleEnabled, currency_code: currency, period_months: months }); if (generated) { setSelectedSnapshotId(null); await refresh(); } } catch (reason) { setError(String(reason)); } finally { setBusy(false); } };
  const currencySnapshots = forecasts.filter((item) => item.currency_code === currency);
  const latestSnapshot = currencySnapshots[0];
  const snapshot = currencySnapshots.find((item) => item.id === selectedSnapshotId) ?? latestSnapshot;
  const comparisonSnapshot = latestSnapshot && snapshot && latestSnapshot.id !== snapshot.id ? latestSnapshot : null;
  const periods = snapshot?.periods ?? [];
  const observedRange = snapshot ? computeObservedRange(snapshot.assumptions) : null;
  const lastPeriod = periods[periods.length - 1];
  const monthlyIncome = snapshot?.assumptions.average_income_minor ?? 0;
  const monthlyExpenses = (snapshot?.assumptions.average_non_subscription_expense_minor ?? 0) + (snapshot?.assumptions.normalized_active_subscription_minor ?? 0);
  const baseEnding = lastPeriod?.predicted_ending_balance_minor ?? snapshot?.assumptions.starting_balance_minor ?? 0;
  const parsedGoalBalance = goalBalance.trim() === "" ? NaN : Number(goalBalance);
  const goalTargetMinor = Number.isFinite(parsedGoalBalance) && parsedGoalBalance >= 0 && parsedGoalBalance <= Number.MAX_SAFE_INTEGER / 100
    ? Math.round(parsedGoalBalance * 100)
    : null;
  const targetMonth = periods.some((period) => period.month_start === goalMonthStart) ? goalMonthStart : periods[0]?.month_start || "";
  const goalAdjustment = goalTargetMinor === null ? null : monthlyAdjustmentForGoal(periods, goalTargetMinor, targetMonth);
  const scenarioMonthlyAdjustment = scenarioMode === "target"
    ? goalAdjustment ?? 0
    : Math.round(monthlyIncome * incomeDelta / 100 - monthlyExpenses * expenseDelta / 100);
  const scenarioEnding = baseEnding + scenarioMonthlyAdjustment * periods.length;
  const historyMonths = snapshot?.assumptions.history_months ?? snapshot?.assumptions.history?.length ?? HISTORY_MONTHS;
  // Savings contributions are goal tracking only: they never leave the ledger balance, so they are not deducted here.
  const netMonthly = monthlyIncome - monthlyExpenses;
  async function promoteToBudgetTemplate() {
    if (!snapshot) return;
    setBusy(true); setError(""); setMessage("");
    try {
      if (snapshot.currency_code !== "KES") throw new Error("Budget templates currently support KES forecasts only.");
      const items = [];
      if (snapshot.assumptions.average_income_minor > 0) {
        if (!incomeCategoryId) throw new Error("Create an income category before promoting this forecast.");
        items.push({ item_type: "income", category_id: incomeCategoryId, label: "Forecast monthly income", amount_minor: snapshot.assumptions.average_income_minor });
      }
      if (monthlyExpenses > 0) {
        if (!expenseCategoryId) throw new Error("Create an expense category before promoting this forecast.");
        items.push({ item_type: "expense", category_id: expenseCategoryId, label: "Forecast monthly expenses", amount_minor: monthlyExpenses });
      }
      if ((snapshot.assumptions.average_savings_contribution_minor ?? 0) > 0) items.push({ item_type: "savings", category_id: null, label: "Forecast monthly savings", amount_minor: snapshot.assumptions.average_savings_contribution_minor });
      if (!items.length) throw new Error("This forecast has no positive monthly amounts to add to a budget.");
      await invoke<string>("create_budget_template", { request: { name: `Forecast ${snapshot.generated_at.slice(0, 10)}`, currency_code: snapshot.currency_code, items } });
      setMessage("A reusable budget template was created from this forecast. It does not change transactions or existing monthly budgets.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "The forecast could not be added to a budget template."); }
    finally { setBusy(false); }
  }
  async function exportScenarioAudit() {
    if (!snapshot) return;
    setExportBusy(true); setError(""); setMessage("");
    try {
      const scenarioAdjustment = scenarioMonthlyAdjustment;
      const rows = [
        ["snapshot_generated_at", "month", "forecast_income_minor", "forecast_expense_minor", "forecast_ending_balance_minor", "scenario_mode", "income_change_percent", "expense_change_percent", "scenario_monthly_adjustment_minor", "goal_target_balance_minor", "goal_target_month", "scenario_ending_balance_minor"],
        ...periods.map((period, index) => [snapshot.generated_at, period.month_start.slice(0, 7), String(period.predicted_income_minor), String(period.predicted_expense_minor), String(period.predicted_ending_balance_minor), scenarioMode, String(incomeDelta), String(expenseDelta), String(scenarioAdjustment), scenarioMode === "target" && goalTargetMinor !== null ? String(goalTargetMinor) : "", scenarioMode === "target" ? targetMonth : "", String(period.predicted_ending_balance_minor + scenarioAdjustment * (index + 1))]),
      ];
      const csv = serializeCsv(rows, [0, 1, 5, 6, 7, 10]);
      const result = await saveTextFile(csv, `etracker-scenario-audit-${snapshot.generated_at.slice(0, 10)}.csv`, "CSV spreadsheet", "csv");
      setMessage(result === "saved" ? "Scenario audit CSV saved." : "CSV export cancelled; no file was written.");
    } catch { setError("The scenario report could not be saved. Check the selected location and try again."); }
    finally { setExportBusy(false); }
  }
  return <section className="forecast-screen space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-4"><div><p className="workspace-accent font-mono text-xs font-semibold uppercase tracking-[0.1em]">Ledger / Insights / Forecasting &amp; scenarios</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Financial Forecasting &amp; What-If Ledger Engine</h1><p className="workspace-muted mt-2 max-w-3xl text-sm">Local estimates use completed history, active subscriptions, and saved budget context. Forecasts do not change transactions or balances.</p></div></header>
    <section className="workspace-panel grid items-end gap-3 rounded-lg p-4 sm:grid-cols-[1fr_1fr_auto]">
      <label className="text-xs font-semibold">Currency<select aria-label="Forecast currency" value={currency} onChange={(event) => setCurrency(event.target.value)} className="mt-1 block w-full rounded-md border px-3 py-2 text-sm">{currencies.map((item) => <option key={item}>{item}</option>)}</select></label>
      <fieldset className="min-w-0"><legend className="text-xs font-semibold">Forecast horizon</legend><div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Forecast length">{[1, 3, 6, 12].map((value) => <button key={value} type="button" aria-pressed={months === value} onClick={() => setMonths(value)} className={`rounded-sm border px-3 py-2 text-xs font-semibold ${months === value ? "border-violet-300 bg-violet-50 text-violet-800" : "border-slate-200 bg-white text-slate-600"}`}>{value} mo</button>)}</div></fieldset>
      <button type="button" disabled={busy} onClick={create} className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Generating…" : "Generate forecast"}</button>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 sm:col-span-3"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={scheduleEnabled} onChange={(event) => setScheduleEnabled(event.target.checked)} /><span><strong>Generate monthly</strong><span className="workspace-muted ml-2 text-xs">When ETracker starts</span></span></label>      <button type="button" disabled={busy} onClick={saveSchedule} className="rounded-md border border-slate-300 px-3 py-2 text-sm">{busy ? "Saving…" : "Save schedule"}</button></div>
    </section>
    {error && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</p>}{message && <p role="status" className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    {loading && !snapshot ? <p role="status" className="workspace-panel rounded-lg p-8 text-center text-sm">Loading saved forecasts…</p> : forecastLoadError && !snapshot ? <div className="workspace-panel rounded-lg p-6 text-center"><p role="status" className="text-sm">Saved forecasts could not be loaded.</p><button type="button" onClick={() => { setLoading(true); void refresh(); }} className="mt-3 rounded-md border border-slate-300 px-3 py-2 text-sm">Retry loading forecasts</button></div> : !snapshot ? <p className="workspace-panel rounded-lg p-8 text-center text-sm">{forecasts.length ? `No forecast snapshots are saved in ${currency}. Choose another currency or generate a forecast.` : "No forecast snapshots yet. Generate one to save a view based on current assumptions."}</p> : <>
      <section className="workspace-panel flex flex-wrap items-end gap-3 rounded-lg p-4">
        <label className="min-w-[14rem] flex-1 text-xs font-semibold">Saved forecast snapshot
          <select aria-label="Saved forecast snapshot" value={snapshot.id} onChange={(event) => setSelectedSnapshotId(event.target.value)} className="mt-1 block w-full rounded-md border px-3 py-2 text-sm">
            {currencySnapshots.map((item) => <option key={item.id} value={item.id}>{new Date(item.generated_at).toLocaleString()} · {item.period_months} months · {item.confidence}</option>)}
          </select>
        </label>
        {comparisonSnapshot && <p role="status" className="workspace-muted text-xs">Comparing this snapshot with the latest saved forecast from {new Date(comparisonSnapshot.generated_at).toLocaleString()}.</p>}
      </section>
      {comparisonSnapshot && <section className="workspace-panel rounded-lg p-4" aria-label="Forecast snapshot comparison">
        <h2 className="font-semibold">Snapshot comparison</h2>
        <p className="workspace-muted mt-1 text-xs">Selected snapshot versus the latest forecast in {currency}. Different outlook lengths compare at each snapshot’s own final month.</p>
        <p className="workspace-muted mt-2 text-xs">Values are listed in this order: selected snapshot, then latest snapshot.</p>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="workspace-muted text-xs">Starting balance</dt><dd className="font-mono">{money(snapshot.assumptions.starting_balance_minor, currency)} <span className="workspace-muted">vs</span> {money(comparisonSnapshot.assumptions.starting_balance_minor, currency)}</dd></div>
          <div><dt className="workspace-muted text-xs">Monthly net flow</dt><dd className="font-mono">{money((snapshot.assumptions.average_income_minor - snapshot.assumptions.average_non_subscription_expense_minor - snapshot.assumptions.normalized_active_subscription_minor), currency)} <span className="workspace-muted">vs</span> {money((comparisonSnapshot.assumptions.average_income_minor - comparisonSnapshot.assumptions.average_non_subscription_expense_minor - comparisonSnapshot.assumptions.normalized_active_subscription_minor), currency)}</dd></div>
          <div><dt className="workspace-muted text-xs">Ending balance</dt><dd className="font-mono">{money(snapshot.periods[snapshot.periods.length - 1]?.predicted_ending_balance_minor ?? snapshot.assumptions.starting_balance_minor, currency)} <span className="workspace-muted">vs</span> {money(comparisonSnapshot.periods[comparisonSnapshot.periods.length - 1]?.predicted_ending_balance_minor ?? comparisonSnapshot.assumptions.starting_balance_minor, currency)}</dd></div>
        </dl>
      </section>}
      <ForecastVerdict observedRange={observedRange} periods={periods} startingBalance={snapshot.assumptions.starting_balance_minor} currency={snapshot.currency_code} scenarioMonthlyAdjustmentMinor={scenarioMonthlyAdjustment} footnote={`Starting from ${money(snapshot.assumptions.starting_balance_minor, snapshot.currency_code)} today · History coverage: ${snapshot.confidence} (${snapshot.assumptions.active_months_with_activity} of ${historyMonths} months with activity)`} />
      <section className="workspace-panel rounded-lg p-5"><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-xl font-semibold">Where your balance may go</h2><p className="workspace-muted mt-1 text-xs">Built from activity between {snapshot.assumptions.history_start} and {snapshot.assumptions.history_end}. A deterministic estimate, not a probability range.</p></div><span className="status-chip">{snapshot.currency_code} · {snapshot.period_months}-month outlook</span></div><div className="mt-4"><ForecastTrajectoryChart observedRange={observedRange} periods={periods} startingBalance={snapshot.assumptions.starting_balance_minor} historyEnd={snapshot.assumptions.history_end} history={snapshot.assumptions.history} currency={snapshot.currency_code} scenarioMonthlyAdjustmentMinor={scenarioMonthlyAdjustment} /></div></section>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(18rem,0.9fr)]"><section className="workspace-panel space-y-4 rounded-lg p-5"><div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">Try a monthly change</h2><p className="workspace-muted mt-1 max-w-xl text-xs">See how a raise, lower bills, or higher costs could affect your ending balance. The change repeats each month of this outlook and is not saved to your records.</p></div><button type="button" onClick={() => { setIncomeDelta(0); setExpenseDelta(0); setGoalBalance(""); setGoalMonthStart(""); setScenarioMode("percentage"); }} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs">Reset to saved outlook</button></div>
        <label className="block text-xs font-semibold">Scenario type<select aria-label="Scenario type" value={scenarioMode} onChange={(event) => setScenarioMode(event.target.value as "percentage" | "target")} className="mt-1 block w-full rounded-md border px-3 py-2 text-sm"><option value="percentage">Adjust monthly income and expenses</option><option value="target">Seek an ending balance target</option></select></label>
        {scenarioMode === "percentage" ? <><ScenarioSlider label="Monthly income change" value={incomeDelta} onChange={setIncomeDelta} min={-40} max={50} /><ScenarioSlider label="Monthly expenses change" value={expenseDelta} onChange={setExpenseDelta} min={-30} max={30} /></> : <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold">Target ending balance ({currency})<input aria-label="Target ending balance" type="number" min="0" step="0.01" value={goalBalance} onChange={(event) => setGoalBalance(event.target.value)} className="mt-1 block w-full rounded-md border px-3 py-2 text-sm" /></label>
          <label className="text-xs font-semibold">Reach target by<select aria-label="Goal target month" value={targetMonth} onChange={(event) => setGoalMonthStart(event.target.value)} className="mt-1 block w-full rounded-md border px-3 py-2 text-sm">{periods.map((period) => <option key={period.month_start} value={period.month_start}>{period.month_start.slice(0, 7)}</option>)}</select></label>
          <p role={goalAdjustment === null && goalBalance ? "alert" : "status"} className="workspace-muted text-xs sm:col-span-2">{goalBalance === "" ? "Enter a non-negative target to calculate the even monthly adjustment needed." : goalAdjustment === null ? "That target cannot be calculated for the selected forecast month." : `An adjustment of ${money(goalAdjustment, currency)} per month reaches approximately ${money(goalTargetMinor ?? 0, currency)} by ${targetMonth.slice(0, 7)}.`}</p>
        </div>}
        <div className="grid gap-3 rounded-lg border border-[var(--workspace-line)] bg-[var(--workspace-subtle-surface)] p-4 sm:grid-cols-2"><div><p className="workspace-muted text-xs">Saved outlook</p><strong className="mt-1 block font-mono text-xl tabular-nums">{money(baseEnding, snapshot.currency_code)}</strong></div><div><p className="workspace-muted text-xs">With these changes</p><strong className="mt-1 block font-mono text-xl tabular-nums">{money(scenarioEnding, snapshot.currency_code)}</strong></div><p className="workspace-muted text-xs sm:col-span-2">{scenarioMonthlyAdjustment >= 0 ? "Adds" : "Reduces"} {money(Math.abs(scenarioMonthlyAdjustment), snapshot.currency_code)} to the projected balance per month. {scenarioMonthlyAdjustment !== 0 ? "The lighter line in the chart follows this scenario." : "Move either control to compare a second line in the chart."}</p></div>
        <p className="workspace-muted text-xs">Assumptions: income {money(monthlyIncome, snapshot.currency_code)}/mo; expenses {money(snapshot.assumptions.average_non_subscription_expense_minor, snapshot.currency_code)}/mo; subscriptions {money(snapshot.assumptions.normalized_active_subscription_minor, snapshot.currency_code)}/mo; savings tracked toward goals {money(snapshot.assumptions.average_savings_contribution_minor, snapshot.currency_code)}/mo (not deducted from your balance).</p>
      </section><aside className="space-y-4"><section className="workspace-panel rounded-lg p-5"><h2 className="font-semibold">Ledger guardrails</h2><p className="workspace-muted mt-2 text-sm">Generated projections are advisory only; no account or transaction is modified.</p><ul className="mt-3 space-y-2 text-sm"><li className="flex justify-between gap-3"><span>History coverage</span><strong>{snapshot.confidence}</strong></li><li className="flex justify-between gap-3"><span>Observed months</span><strong>{snapshot.assumptions.active_months_with_activity} / {historyMonths}</strong></li><li className="flex justify-between gap-3"><span>Monthly net cash flow</span><strong className="font-mono">{money(netMonthly, snapshot.currency_code)}</strong></li></ul></section><section className="workspace-panel space-y-3 rounded-lg p-5"><h2 className="font-semibold">Use or export this scenario</h2><p className="workspace-muted text-sm">A budget template copies monthly averages as a starting point. Export saves the current what-if assumptions and period results as a CSV. Neither action changes account balances.</p>{snapshot.currency_code === "KES" && monthlyIncome > 0 && <label className="block text-xs font-medium">Income category<select aria-label="Forecast income category" value={incomeCategoryId} onChange={(event) => setIncomeCategoryId(event.target.value)} className="mt-1 block w-full rounded-md border px-3 py-2 text-sm"><option value="">Choose category</option>{incomeCategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}{snapshot.currency_code === "KES" && monthlyExpenses > 0 && <label className="block text-xs font-medium">Expense category<select aria-label="Forecast expense category" value={expenseCategoryId} onChange={(event) => setExpenseCategoryId(event.target.value)} className="mt-1 block w-full rounded-md border px-3 py-2 text-sm"><option value="">Choose category</option>{expenseCategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}{snapshot.currency_code !== "KES" && <p className="text-xs text-amber-800">Budget templates currently support KES only.</p>}<button type="button" disabled={busy || snapshot.currency_code !== "KES"} onClick={() => void promoteToBudgetTemplate()} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm disabled:opacity-50">{busy ? "Creating template…" : "Promote to budget plan"}</button><button type="button" disabled={exportBusy} onClick={() => void exportScenarioAudit()} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm disabled:opacity-50">{exportBusy ? "Saving CSV…" : "Export simulation audit"}</button>{navigate && <button type="button" onClick={() => navigate("Budgeting")} className="w-full text-center text-sm font-medium underline">Open Budgeting</button>}</section></aside></div>
      {snapshot.limitations.length > 0 && <section className="workspace-panel rounded-lg p-5"><h2 className="font-semibold">Model limitations</h2><ul className="workspace-muted mt-2 list-inside list-disc space-y-1 text-sm">{snapshot.limitations.map((item) => <li key={item}>{item}</li>)}</ul></section>}
      <section className="workspace-panel overflow-hidden rounded-lg"><div className="border-b border-slate-200 px-4 py-3"><h2 className="text-lg font-semibold">Saved forecast periods</h2><p className="workspace-muted text-xs">Generated {snapshot.generated_at}</p></div><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase"><tr><th className="px-4 py-3">Month</th><th>Income</th><th>Expenses incl. subscriptions</th><th>Of which subscriptions</th><th>Savings (goal tracking)</th><th>End balance</th><th>Evaluation</th></tr></thead><tbody>{periods.map((period) => <tr key={period.month_start} className="border-t border-slate-100"><td className="px-4 py-3 font-mono">{period.month_start.slice(0, 7)}</td><td>{money(period.predicted_income_minor, snapshot.currency_code)}</td><td>{money(period.predicted_expense_minor, snapshot.currency_code)}</td><td>{money(period.predicted_subscription_minor, snapshot.currency_code)}</td><td>{money(period.predicted_savings_minor, snapshot.currency_code)}</td><td className="font-mono font-semibold">{money(period.predicted_ending_balance_minor, snapshot.currency_code)}</td><td>{period.evaluation ? "Evaluated" : monthEnded(period.month_start) ? <button type="button" disabled={busy} onClick={() => void evaluate(snapshot.id, period.month_start)} className="rounded-md border border-slate-300 px-2 py-1 text-xs">Evaluate</button> : <span className="workspace-muted">Forecast</span>}</td></tr>)}</tbody></table></div></section>
    </>}
  </section>;
}

function ScenarioSlider({ label, value, onChange, min, max }: { label: string; value: number; onChange: (value: number) => void; min: number; max: number }) { return <label className="block rounded-md bg-slate-50 p-3"><span className="flex justify-between gap-3 text-sm"><span>{label}</span><strong className="font-mono">{value > 0 ? "+" : ""}{value}%</strong></span><input aria-label={label} type="range" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))} className="mt-3 w-full"/><span className="workspace-muted mt-1 flex justify-between text-[11px]"><span>{min}%</span><span>{max}%</span></span></label>; }
