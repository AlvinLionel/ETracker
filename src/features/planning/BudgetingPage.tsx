import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listActiveCategories } from "../transactions/api/transactions";
import { formatMoney as formatCurrency } from "../../shared/formatMoney";
import { serializeCsv } from "../analytics/csv";
import { saveTextFile } from "../../shared/saveTextFile";
import { focusAndScrollTo } from "../../shared/focusAndScrollTo";

type Category = { id: string; name: string; category_type: string };
const matchesBudgetCategory = (category: Category, itemType: Draft["item_type"]) =>
  category.category_type === itemType || (itemType === "expense" && category.category_type === "emergency");
type Template = { id: string; name: string; currency_code: string };
type Period = { id: string; name: string; currency_code: string; starts_on: string; ends_on: string };
type Line = { id: string; item_type: string; category_id: string | null; label: string; planned_minor: number; actual_minor: number };
type Performance = { actual_income_minor: number; actual_expense_minor: number; actual_savings_minor: number; unallocated_minor: number };
type Draft = { item_type: "income" | "expense" | "savings"; category_id: string; label: string; amount: string; actual_minor?: number };
const emptyDraft = (): Draft => ({ item_type: "expense", category_id: "", label: "", amount: "" });
const money = (minor: number, currency: string) => formatCurrency(minor, currency);

export default function BudgetingPage({ initialMonth, navigate }: { initialMonth?: string; navigate?: (page: string) => void } = {}) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [performance, setPerformance] = useState<Performance | null>(null);
  const [templateName, setTemplateName] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([emptyDraft()]);
  const [templateId, setTemplateId] = useState("");
  const [editingTemplate, setEditingTemplate] = useState(false);
  const [month, setMonth] = useState(initialMonth ?? new Date().toISOString().slice(0, 7));
  const [selectedPeriod, setSelectedPeriod] = useState("");
  const [editingPeriod, setEditingPeriod] = useState(false);
  const [periodDrafts, setPeriodDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [planFile, setPlanFile] = useState<File | null>(null);
  const [planBytes, setPlanBytes] = useState<number[]>([]);
  const [planSheets, setPlanSheets] = useState<string[]>([]);
  const [planSheet, setPlanSheet] = useState("");
  const currency = periods.find((period) => period.id === selectedPeriod)?.currency_code ?? "KES";
  const totals = useMemo(() => lines.reduce((result, line) => { result[line.item_type] = (result[line.item_type] ?? 0) + line.planned_minor; if (line.item_type === "expense") result.actual = (result.actual ?? 0) + line.actual_minor; return result; }, {} as Record<string, number>), [lines]);
  const plannedRemaining = (totals.income ?? 0) - (totals.expense ?? 0) - (totals.savings ?? 0);
  const tableLines = editingPeriod
    ? periodDrafts.map((line, index) => ({ id: `edit-${index}`, item_type: line.item_type, category_id: line.category_id || null, label: line.label, amount: line.amount, planned_minor: Math.round(Number(line.amount || "0") * 100), actual_minor: line.actual_minor ?? 0 }))
    : lines.map((line) => ({ ...line, amount: (line.planned_minor / 100).toFixed(2) }));
  const expenseProgress = tableLines.filter((line) => line.item_type === "expense");

  async function refresh() {
    const [nextTemplates, nextPeriods] = await Promise.all([invoke<Template[]>("list_budget_templates"), invoke<Period[]>("list_budget_periods")]);
    setTemplates(nextTemplates); setPeriods(nextPeriods);
    if (!templateId && nextTemplates[0]) setTemplateId(nextTemplates[0].id);
    if (!selectedPeriod && nextPeriods[0]) setSelectedPeriod(nextPeriods[0].id);
  }
  async function loadPeriod(id: string) { setSelectedPeriod(id); if (!id) { setLines([]); setPerformance(null); return; } const [nextLines, totals] = await Promise.all([invoke<Line[]>("get_budget_period_items", { budgetId: id }), invoke<Performance>("get_budget_period_totals", { budgetId: id })]); setLines(nextLines); setPerformance(totals); }
  useEffect(() => { if (initialMonth) setMonth(initialMonth); }, [initialMonth]);
  useEffect(() => { Promise.all([listActiveCategories("income"), listActiveCategories("expense")]).then(([income, expense]) => setCategories([...income, ...expense])).catch(() => setError("Categories could not be loaded. Open Categories and try again.")); refresh().catch(() => setError("Budget plans could not be loaded.")); }, []);
  useEffect(() => { if (selectedPeriod) Promise.all([invoke<Line[]>("get_budget_period_items", { budgetId: selectedPeriod }), invoke<Performance>("get_budget_period_totals", { budgetId: selectedPeriod })]).then(([nextLines, totals]) => { setLines(nextLines); setPerformance(totals); }).catch(() => setError("Budget details could not be loaded.")); }, [selectedPeriod]);

  function applyImportedPlan(rows: string[][], fileName: string) {
    if (rows.length < 2) throw new Error("The selected sheet needs a header row and at least one plan row.");
    const headers = rows[0].map((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
    const labelIndex = headers.findIndex((value) => /category|budget item|plan item|label|description|item name/.test(value));
    const amountIndex = headers.findIndex((value) => /planned amount|budget amount|planned|target|amount/.test(value));
    const typeIndex = headers.findIndex((value) => /item type|plan type|type/.test(value));
    if (labelIndex < 0 || amountIndex < 0) throw new Error("Choose a budget spreadsheet with a category or item column and a planned amount column.");
    const imported: Draft[] = [];
    const invalidRows: number[] = [];
    for (const [index, row] of rows.slice(1).entries()) {
      const label = row[labelIndex]?.trim() ?? "";
      const rawAmount = (row[amountIndex] ?? "").replace(/[,$\s]/g, "").replace(/^[A-Za-z]{3}/, "");
      if (!label && !rawAmount) continue;
      if (!label || !/^\d+(?:\.\d{1,2})?$/.test(rawAmount)) { invalidRows.push(index + 2); continue; }
      const typeText = typeIndex >= 0 ? row[typeIndex]?.toLowerCase() ?? "" : "";
      let item_type: Draft["item_type"] = /saving|goal/.test(typeText) ? "savings" : /income|revenue|earning/.test(typeText) ? "income" : "expense";
      const category = categories.find((entry) => entry.name.trim().toLowerCase() === label.toLowerCase());
      if (typeIndex < 0 && category?.category_type === "income") item_type = "income";
      if (typeIndex < 0 && category?.category_type === "expense") item_type = "expense";
      const [whole, fraction = ""] = rawAmount.split(".");
      const minor = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
      if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) { invalidRows.push(index + 2); continue; }
      imported.push({ item_type, category_id: item_type === "savings" || category?.category_type !== item_type ? "" : category.id, label, amount: `${whole}.${(fraction + "00").slice(0, 2)}` });
    }
    if (invalidRows.length) throw new Error(`Review invalid amount or item values on spreadsheet rows ${invalidRows.join(", ")}. Nothing was imported.`);
    if (!imported.length) throw new Error("No usable planned items were found.");
    setTemplateName(fileName.replace(/\.[^.]+$/, "")); setDrafts(imported); setEditingTemplate(false); setTemplateId("");
    setMessage(`${imported.length} plan items loaded for review. Check categories and amounts, then save the template.`);
  }
  async function loadPlanFile(file: File | null) {
    setPlanFile(file); setPlanBytes([]); setPlanSheets([]); setPlanSheet(""); setError("");
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { setError("Budget files must be 25 MiB or smaller."); setPlanFile(null); return; }
    try {
      const extension = file.name.split(".").pop()?.toLowerCase();
      if (extension === "csv") {
        applyImportedPlan(await invoke<string[][]>("csv_rows", { contents: await file.text() }), file.name);
      } else if (["xls", "xlsx"].includes(extension ?? "")) {
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer())); setPlanBytes(bytes);
        const sheets = await invoke<string[]>("xlsx_sheet_names", { contents: bytes }); setPlanSheets(sheets); setPlanSheet(sheets[0] ?? "");
      } else throw new Error("Choose a CSV or Excel budget plan (.xls or .xlsx).");
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  async function loadPlanSheet() {
    try { if (!planFile) throw new Error("Choose a budget workbook first."); applyImportedPlan(await invoke<string[][]>("xlsx_rows", { contents: planBytes, sheetName: planSheet, headerRow: 1 }), planFile.name); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }

  async function saveTemplate(event: React.FormEvent) {
    event.preventDefault(); setError(""); setMessage("");
    try {
      const items = drafts.map((draft) => {
        const amount = draft.amount.trim();
        if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) throw new Error("Enter a valid positive amount for each planned item.");
        const [whole, fraction = ""] = amount.split(".");
        const amount_minor = Number(BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2)));
        return { item_type: draft.item_type, category_id: draft.item_type === "savings" ? null : draft.category_id || null, label: draft.label.trim(), amount_minor };
      });
      if (editingTemplate) {
        await invoke("update_budget_template", { templateId, name: templateName, items });
        setMessage("Template updated. Existing monthly budgets retain their copied values.");
      } else {
        const id = await invoke<string>("create_budget_template", { request: { name: templateName, currency_code: "KES", items } });
        setTemplateId(id); setMessage("Budget template saved.");
      }
      setTemplateName(""); setDrafts([emptyDraft()]); setEditingTemplate(false); await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  async function beginTemplateEdit() {
    if (!templateId) return;
    try {
      const template = templates.find((item) => item.id === templateId);
      const items = await invoke<{ item_type: Draft["item_type"]; category_id: string | null; label: string; amount_minor: number }[]>("list_budget_template_items", { templateId });
      setTemplateName(template?.name ?? "");
      setDrafts(items.map((item) => ({ item_type: item.item_type, category_id: item.category_id ?? "", label: item.label, amount: (item.amount_minor / 100).toFixed(2) })));
      setEditingTemplate(true); setError("");
    } catch { setError("The selected template could not be loaded for editing."); }
  }
  async function createPeriod(event: React.FormEvent) {
    event.preventDefault(); setError(""); setMessage("");
    try { const id = await invoke<string>("create_budget_period", { templateId, month }); await refresh(); await loadPeriod(id); setMessage("Monthly budget created as an independent plan."); focusAndScrollTo("budget-period-review"); }
    catch (reason) { setError(typeof reason === "string" ? reason : "The monthly budget could not be created."); }
  }
  function beginPeriodEdit() { setPeriodDrafts(lines.map((line) => ({ item_type: line.item_type as Draft["item_type"], category_id: line.category_id ?? "", label: line.label, amount: (line.planned_minor / 100).toFixed(2), actual_minor: line.actual_minor }))); setEditingPeriod(true); }
  async function savePeriodEdit() {
    setError("");
    try {
      const items = periodDrafts.map((draft) => {
        const amount = draft.amount.trim();
        if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) throw new Error("Enter a valid positive amount for each planned item.");
        const [whole, fraction = ""] = amount.split(".");
        const amount_minor = Number(BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2)));
        return { item_type: draft.item_type, category_id: draft.item_type === "savings" ? null : draft.category_id || null, label: draft.label.trim(), amount_minor };
      });
      await invoke("update_budget_period_items", { budgetId: selectedPeriod, items });
      setEditingPeriod(false); await loadPeriod(selectedPeriod); setMessage("Monthly plan updated independently.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "The monthly plan could not be saved."); }
  }

  async function exportPeriodCsv() {
    const selectedBudget = periods.find((period) => period.id === selectedPeriod);
    if (!selectedBudget) {
      setError("Select a saved budget period before exporting.");
      return;
    }
    const rows = [["label", "type", "category", "planned_minor", "actual_minor", "variance_minor", "currency"], ...tableLines.map((line) => [line.label, line.item_type, categories.find((category) => category.id === line.category_id)?.name ?? "", String(line.planned_minor), String(line.actual_minor), String(line.item_type === "expense" ? line.planned_minor - line.actual_minor : 0), currency])];
    const csv = serializeCsv(rows, [0, 1, 2, 6]);
    setError(""); setMessage("");
    try { const result = await saveTextFile(csv, `etracker-budget-${selectedBudget.starts_on.slice(0, 7)}.csv`, "CSV spreadsheet", "csv"); setMessage(result === "saved" ? "Budget plan CSV saved." : "CSV export cancelled; no file was written."); }
    catch { setError("Budget plan CSV could not be saved. Check the selected location and try again."); }
  }

  return <section className="budgeting-screen space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-4"><div><p className="workspace-accent font-mono text-xs font-semibold uppercase tracking-[0.1em]">Planning / Envelope method</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Monthly Budget &amp; Envelope Allocation <span className="workspace-muted font-normal">// {periods.find((period) => period.id === selectedPeriod)?.name ?? month}</span></h1><p className="workspace-muted mt-2 text-sm">Start with a reusable template, create an independent monthly plan, then compare it with posted activity.</p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={() => document.getElementById("budget-template")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="rounded-md border border-slate-300 px-3 py-2 text-sm">Create or edit template</button><button type="button" onClick={() => document.getElementById("budget-period-setup")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white">Create monthly plan</button></div></header>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}{message && <p role="status" className="text-sm text-emerald-800">{message}</p>}
    {selectedPeriod && <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4"><Summary label="Planned income" amount={totals.income ?? 0} currency={currency}/><Summary label="Actual spend to date" amount={performance?.actual_expense_minor ?? totals.actual ?? 0} currency={currency}/><Summary label="Planned remaining" amount={plannedRemaining} currency={currency}/><Summary label="Unallocated actual" amount={performance?.unallocated_minor ?? 0} currency={currency}/></div>}
    {selectedPeriod && !editingPeriod && expenseProgress.length > 0 && <section className="workspace-panel rounded-lg p-4"><div className="mb-4"><h2 className="text-lg font-semibold">Actual spend against plan</h2><p className="workspace-muted mt-1 text-xs">Posted actuals compared with each line’s planned amount. This is not a month-end projection.</p></div><div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">{expenseProgress.map((line) => { const progress = line.planned_minor > 0 ? Math.max(0, line.actual_minor / line.planned_minor * 100) : 0; const overPlan = line.actual_minor > line.planned_minor; return <div key={line.id} className="min-w-0"><div className="flex items-center justify-between gap-3 text-sm"><strong className="truncate">{line.label}</strong><span className="shrink-0 font-mono text-xs tabular-nums">{money(line.actual_minor, currency)} / {money(line.planned_minor, currency)}</span></div><div className="budget-actual-track mt-2 h-2 overflow-hidden rounded-sm bg-slate-100" role="progressbar" aria-label={`${line.label} actual against plan`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(progress))} aria-valuetext={overPlan ? `Over plan by ${money(line.actual_minor - line.planned_minor, currency)}` : `${Math.round(progress)}% of plan used`}><div className={`h-full rounded-sm ${overPlan ? "bg-rose-700" : "bg-emerald-700"}`} style={{ width: `${Math.min(100, progress)}%` }} /></div><p className={`mt-1 text-right text-xs ${overPlan ? "text-rose-700" : "workspace-muted"}`}>{overPlan ? `Over plan by ${money(line.actual_minor - line.planned_minor, currency)}` : `${Math.round(progress)}% used · ${money(line.planned_minor - line.actual_minor, currency)} remaining`}</p></div>; })}</div></section>}
    <details className="workspace-panel rounded-xl p-5"><summary className="cursor-pointer font-semibold">Import a budget plan</summary><div className="mt-2"><p className="text-sm text-slate-500">Load a CSV or Excel plan into the template editor. Review every item, category and amount before saving.</p><label className="mt-3 block max-w-xl text-sm font-medium">Budget plan file<input aria-label="Budget plan file" type="file" accept=".csv,.xls,.xlsx" onChange={(event) => void loadPlanFile(event.target.files?.[0] ?? null)} className="mt-1 block w-full text-sm" /></label>{planSheets.length > 0 && <div className="mt-3 flex flex-wrap items-end gap-3"><label className="text-sm font-medium">Worksheet<select aria-label="Budget worksheet" value={planSheet} onChange={(event) => setPlanSheet(event.target.value)} className="mt-1 block min-w-64 rounded-md border border-slate-300 bg-white px-3 py-2">{planSheets.map((sheet) => <option key={sheet}>{sheet}</option>)}</select></label><button type="button" onClick={() => void loadPlanSheet()} className="rounded-md border border-slate-300 px-3 py-2 text-sm">Load worksheet</button></div>}{planFile && <p className="mt-2 text-xs text-slate-500">{planFile.name} · imported rows stay local and are not added to account transactions.</p>}</div></details>
    <div className="grid gap-6 lg:grid-cols-2">
      <form id="budget-template" onSubmit={saveTemplate} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">{editingTemplate ? "Edit reusable template" : "1. Create a reusable template"}</h2><p className="mt-1 text-sm text-slate-500">New months copy these values. Later changes stay separate. Importing a plan loads rows here for review before saving.</p></div><button type="button" disabled={!templateId} onClick={() => beginTemplateEdit().catch(() => setError("The selected template could not be loaded for editing."))} className="rounded-md border border-slate-300 px-3 py-2 text-xs disabled:opacity-50">Edit selected template</button></div>
        <label className="block text-sm font-medium">Template to edit or use for a month<select aria-label="Template to edit or use for a month" value={templateId} onChange={(e) => { setTemplateId(e.target.value); setEditingTemplate(false); }} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2"><option value="">Choose a template</option>{templates.map((template) => <option key={template.id} value={template.id}>{template.name} · {template.currency_code}</option>)}</select></label><p className="-mt-2 text-xs text-slate-500">This list contains templates you create here or load from a budget file; ETracker does not add sample plans.</p>
        <label className="block text-sm font-medium">Template name<input required value={templateName} onChange={(e) => setTemplateName(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" /></label>
        {drafts.map((draft, index) => <div key={index} className="grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
          <select aria-label={`Planned item type ${index + 1}`} value={draft.item_type} onChange={(e) => setDrafts((current) => current.map((item, i) => i === index ? { ...item, item_type: e.target.value as Draft["item_type"], category_id: "" } : item))} className="rounded-md border border-slate-300 bg-white px-2 py-2"><option value="expense">Expense</option><option value="income">Income</option><option value="savings">Intended savings</option></select>
          {draft.item_type !== "savings" && <div className="space-y-1"><select aria-label={`Category ${index + 1}`} required value={draft.category_id} onChange={(e) => setDrafts((current) => current.map((item, i) => i === index ? { ...item, category_id: e.target.value } : item))} className="w-full rounded-md border border-slate-300 bg-white px-2 py-2"><option value="">Select category</option>{categories.filter((category) => matchesBudgetCategory(category, draft.item_type)).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select>{categories.filter((category) => matchesBudgetCategory(category, draft.item_type)).length === 0 && <p className="text-xs text-amber-800">No {draft.item_type} categories yet. Add one before saving this template.{navigate && <button type="button" onClick={() => navigate("Categories")} className="ml-1 font-semibold underline">Open Categories</button>}</p>}</div>}
          <input aria-label={`Item label ${index + 1}`} required placeholder={draft.item_type === "savings" ? "Savings goal or purpose" : "Plan label"} value={draft.label} onChange={(e) => setDrafts((current) => current.map((item, i) => i === index ? { ...item, label: e.target.value } : item))} className="rounded-md border border-slate-300 px-3 py-2" />
          <input aria-label={`Planned amount ${index + 1}`} required inputMode="decimal" placeholder="Amount (KES)" value={draft.amount} onChange={(e) => setDrafts((current) => current.map((item, i) => i === index ? { ...item, amount: e.target.value } : item))} className="rounded-md border border-slate-300 px-3 py-2" />
          <button type="button" aria-label={`Remove planned item ${index + 1}`} disabled={drafts.length <= 1} title={drafts.length <= 1 ? "At least one planned item is required." : undefined} onClick={() => setDrafts((current) => current.filter((_, i) => i !== index))} className="justify-self-start rounded-md border border-slate-300 px-3 py-2 text-sm text-red-700 disabled:cursor-not-allowed disabled:opacity-50">Remove item</button>
        </div>)}
        <div className="flex flex-wrap gap-2"><button type="button" onClick={() => setDrafts((current) => [...current, emptyDraft()])} className="rounded-md border border-slate-300 px-3 py-2 text-sm">Add planned item</button><button className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-medium text-white">{editingTemplate ? "Save template changes" : "Save template"}</button>{editingTemplate && <button type="button" onClick={() => { setEditingTemplate(false); setTemplateName(""); setDrafts([emptyDraft()]); }} className="rounded-md border border-slate-300 px-3 py-2 text-sm">Cancel edit</button>}</div>
      </form>
      <form id="budget-period-setup" onSubmit={createPeriod} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <div><h2 className="font-semibold">2. Create a monthly budget</h2><p className="mt-1 text-sm text-slate-500">Choose a saved template and month. Each month is a separate snapshot and does not change with its template.</p></div>
        <label className="block text-sm font-medium">Template<select required value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2"><option value="">Choose a template</option>{templates.map((template) => <option key={template.id} value={template.id}>{template.name} · {template.currency_code}</option>)}</select></label>
        <label className="block text-sm font-medium">Month<input type="month" required value={month} onChange={(e) => setMonth(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" /></label>
        <button disabled={!templateId} className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">Create monthly budget</button>
      </form>
    </div>
    <section id="budget-period-review" tabIndex={-1} className="rounded-xl border border-slate-200 bg-white p-5"><div className="flex flex-wrap items-end justify-between gap-4"><div><h2 className="font-semibold">3. Review monthly plan and actuals</h2><p className="mt-1 text-sm text-slate-500">Edit plan items in rows and compare them with posted statement activity and manual cash entries. Worksheet changes do not alter transaction history.</p></div><label className="text-sm font-medium">Budget period<select aria-label="Budget period" value={selectedPeriod} onChange={(e) => loadPeriod(e.target.value).catch(() => setError("Budget details could not be loaded."))} className="mt-1 block min-w-64 rounded-md border border-slate-300 bg-white px-3 py-2"><option value="">Choose a budget</option>{periods.map((period) => <option key={period.id} value={period.id}>{period.name}</option>)}</select></label></div>
      {selectedPeriod && <><div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Summary label="Planned income" amount={totals.income ?? 0} currency={currency}/><Summary label="Actual income" amount={performance?.actual_income_minor ?? 0} currency={currency}/><Summary label="Planned expenses" amount={totals.expense ?? 0} currency={currency}/><Summary label="Actual expenses" amount={performance?.actual_expense_minor ?? totals.actual ?? 0} currency={currency}/><Summary label="Intended savings" amount={totals.savings ?? 0} currency={currency}/><Summary label="Actual savings" amount={performance?.actual_savings_minor ?? 0} currency={currency}/><Summary label="Planned remaining" amount={plannedRemaining} currency={currency}/><Summary label="Unallocated actual" amount={performance?.unallocated_minor ?? 0} currency={currency}/></div><div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" onClick={exportPeriodCsv} className="rounded-md border border-slate-300 px-3 py-2 text-sm">Export this plan</button>{editingPeriod ? <><button type="button" onClick={() => setPeriodDrafts((current) => [...current, emptyDraft()])} className="rounded-md border border-slate-300 px-3 py-2 text-sm">Add planned item</button><button type="button" onClick={() => savePeriodEdit().catch(() => setError("The monthly plan could not be saved."))} className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-medium text-white">Save monthly plan</button><button type="button" onClick={() => setEditingPeriod(false)} className="rounded-md border border-slate-300 px-3 py-2 text-sm">Cancel</button></> : <button type="button" disabled={!lines.length} onClick={beginPeriodEdit} className="rounded-md border border-slate-300 px-3 py-2 text-sm disabled:opacity-50">Edit this monthly plan</button>}</div><div className="mt-2 overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm"><caption className="sr-only">Monthly financial plan with posted actuals and remaining amounts</caption><thead className="sticky top-0 border-b bg-white text-xs uppercase text-slate-500"><tr><th className="w-12 py-2 text-center">Row</th><th className="py-2">Plan</th><th>Type</th><th className="text-right">Planned</th><th className="text-right">Actual</th><th className="text-right">Variance</th>{editingPeriod && <th />}</tr></thead><tbody>{tableLines.map((line, index) => { const actual = line.actual_minor; const planned = line.planned_minor; const isEditing = editingPeriod; return <tr key={line.id} className="border-b border-slate-100"><td className="bg-slate-50 py-3 text-center text-xs tabular-nums text-slate-500">{index + 1}</td><td className="py-3">{isEditing ? <div className="flex flex-col gap-2"><input aria-label={`Plan label ${index + 1}`} value={line.label} onChange={(e) => setPeriodDrafts((current) => current.map((item, i) => i === index ? { ...item, label: e.target.value } : item))} className="rounded-md border border-slate-300 px-2 py-1" />{line.item_type !== "savings" && <select aria-label={`Plan category ${index + 1}`} value={line.category_id ?? ""} onChange={(e) => setPeriodDrafts((current) => current.map((item, i) => i === index ? { ...item, category_id: e.target.value } : item))} className="rounded-md border border-slate-300 bg-white px-2 py-1">{categories.filter((category) => matchesBudgetCategory(category, line.item_type as Draft["item_type"])).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select>}</div> : line.label}</td><td>{isEditing ? <select aria-label={`Plan type ${index + 1}`} value={line.item_type} onChange={(e) => setPeriodDrafts((current) => current.map((item, i) => i === index ? { ...item, item_type: e.target.value as Draft["item_type"], category_id: "" } : item))} className="rounded-md border border-slate-300 bg-white px-2 py-1"><option value="expense">Expense</option><option value="income">Income</option><option value="savings">Savings</option></select> : <span className="capitalize">{line.item_type}</span>}</td><td className="text-right">{isEditing ? <input aria-label={`Plan amount ${index + 1}`} inputMode="decimal" value={line.amount} onChange={(e) => setPeriodDrafts((current) => current.map((item, i) => i === index ? { ...item, amount: e.target.value } : item))} className="w-28 rounded-md border border-slate-300 px-2 py-1 text-right" /> : money(line.planned_minor, currency)}</td><td className="text-right">{line.item_type === "expense" || line.item_type === "income" ? money(actual, currency) : "—"}</td><td className="text-right">{line.item_type === "expense" ? money(planned-actual, currency) : "—"}</td>{isEditing && <td><button type="button" aria-label={`Remove plan item ${index + 1}`} disabled={periodDrafts.length <= 1} title={periodDrafts.length <= 1 ? "At least one planned item is required." : undefined} onClick={() => setPeriodDrafts((current) => current.filter((_, i) => i !== index))} className="text-xs text-red-700 disabled:cursor-not-allowed disabled:opacity-50">Remove</button></td>}</tr>; })}</tbody></table></div></>}
      {!selectedPeriod && <p className="mt-5 text-sm text-slate-500">Create a monthly budget to review its plan and actual spending.</p>}
    </section>
  </section>;
}

function Summary({ label, amount, currency }: { label: string; amount: number; currency: string }) { return <div className="rounded-lg bg-slate-50 px-4 py-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 font-semibold">{money(amount, currency)}</p></div>; }
