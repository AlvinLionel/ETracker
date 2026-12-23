import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirmAction } from "../../shared/confirmAction";
import { formatMoney } from "../../shared/formatMoney";
import { focusAndScrollTo } from "../../shared/focusAndScrollTo";

type Category = { id: string; name: string; category_type: "income" | "expense" | "emergency"; is_system: boolean };
type Rule = { category_id: string; category_name: string; category_type: "income" | "expense"; match_text: string };
type Suggestion = { category_name: string; category_type: "income" | "expense"; match_text: string; occurrence_count: number };
type AppliedSuggestion = Suggestion & { updated_existing_category: boolean; categorized_transaction_count: number };
type SuggestionTransaction = { id: string; occurred_at: string; account_name: string; description: string; amount_minor: number; currency_code: string };
type SavedRules = { rules: Rule[]; categorized_transaction_count: number };

function normalizeCategoryText(value: string) {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ").replace(/s$/, "");
}

export default function CategoriesPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [name, setName] = useState("");
  const [categoryTypeChoice, setCategoryTypeChoice] = useState<Category["category_type"] | "other">("expense");
  const categoryNameInput = useRef<HTMLInputElement>(null);
  const activeCategoriesRef = useRef<HTMLDetailsElement>(null);
  const [identityTerms, setIdentityTerms] = useState("");
  const [rules, setRules] = useState<Rule[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [dismissedSuggestions, setDismissedSuggestions] = useState<Set<string>>(() => new Set());
  const [suggestionsBusy, setSuggestionsBusy] = useState(true);
  const [applyingSuggestion, setApplyingSuggestion] = useState("");
  const [reviewingSuggestion, setReviewingSuggestion] = useState("");
  const [reviewTransactions, setReviewTransactions] = useState<SuggestionTransaction[]>([]);
  const [loadingReview, setLoadingReview] = useState("");
  const [selectedSuggestionCategories, setSelectedSuggestionCategories] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<Category | null>(null);
  const [editingName, setEditingName] = useState("");
  const [editingTerms, setEditingTerms] = useState("");
  const [editingType, setEditingType] = useState<Category["category_type"]>("expense");
  const [deleteBlocked, setDeleteBlocked] = useState<Category | null>(null);
  const [categoryType, setCategoryType] = useState<Category["category_type"]>("expense");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [income, expenses] = await Promise.all([
      invoke<Category[]>("list_active_categories", { categoryType: "income" }),
      invoke<Category[]>("list_active_categories", { categoryType: "expense" }),
    ]);
    setCategories([...expenses, ...income]);
  }, []);

  useEffect(() => { void refresh().catch(() => setError("Categories could not be loaded.")); }, [refresh]);
  useEffect(() => {
    if (categoryTypeChoice === "other") categoryNameInput.current?.focus();
  }, [categoryTypeChoice]);
  async function refreshRulesAndSuggestions() {
    const [nextRules, nextSuggestions] = await Promise.all([
      invoke<Rule[]>("list_import_category_rules"),
      invoke<Suggestion[]>("list_import_category_suggestions"),
    ]);
    setRules(Array.isArray(nextRules) ? nextRules : []);
    setSuggestions(Array.isArray(nextSuggestions) ? nextSuggestions : []);
    setSuggestionsBusy(false);
  }
  useEffect(() => { void refreshRulesAndSuggestions().catch(() => { setError("Category rules or suggestions could not be loaded."); setSuggestionsBusy(false); }); }, []);

  function terms(value: string) { return value.split(/[\n,;]/).map((item) => item.trim()).filter(Boolean); }
  function focusActiveCategories() {
    if (activeCategoriesRef.current) activeCategoriesRef.current.open = true;
    focusAndScrollTo("active-category-section");
  }

  async function createCategory(event: FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    const normalizedName = name.trim();
    if (!normalizedName) { setError("Enter a category name."); return; }
    const matches = terms(identityTerms);
    if (!matches.length) { setError("Add at least one phrase the system can recognize in statement descriptions."); return; }
    setBusy(true);
    try {
      const category = await invoke<Category>("create_category", { name: normalizedName, categoryType });
      let categorizedCount = 0;
      try {
        const saved = await invoke<SavedRules>("save_import_category_rule", { categoryId: category.id, categoryName: normalizedName, categoryType: categoryType === "income" ? "income" : "expense", matchTexts: matches });
        categorizedCount = saved.categorized_transaction_count;
      } catch (reason) {
        await invoke("delete_category", { id: category.id }).catch(() => undefined);
        throw reason;
      }
      setName("");
      setIdentityTerms("");
      setMessage(`${categoryType === "expense" ? "Expense" : categoryType === "emergency" ? "Emergency" : "Income"} category created. Categorized ${categorizedCount} matching existing uncategorized imported transaction${categorizedCount === 1 ? "" : "s"} across all accounts. Future imports will match automatically; existing manual categories were left unchanged.`);
      await Promise.all([refresh(), refreshRulesAndSuggestions()]);
      focusActiveCategories();
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Category could not be created.");
    } finally { setBusy(false); }
  }

  function beginEdit(category: Category) {
    setEditing(category); setEditingName(category.name);
    setEditingTerms(rules.filter((rule) => rule.category_id === category.id).map((rule) => rule.match_text).join(", "));
    setEditingType(category.category_type === "income" ? "income" : "expense");
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault(); if (!editing) return;
    setError(""); setMessage(""); setBusy(true);
    const matchType = editingType === "income" ? "income" : "expense";
    try {
      const matches = terms(editingTerms);
      if (!matches.length) { setError("Keep at least one identifying phrase so imports can continue matching this category."); return; }
      const saved = await invoke<SavedRules>("save_import_category_rule", { categoryId: editing.id, categoryName: editingName.trim(), categoryType: matchType, matchTexts: matches });
      setMessage(`${editingName.trim()} updated. Categorized ${saved.categorized_transaction_count} matching existing uncategorized imported transaction${saved.categorized_transaction_count === 1 ? "" : "s"} across all accounts; manual categories were left unchanged. Future imports use the revised rules.`); setEditing(null);
      await Promise.all([refresh(), refreshRulesAndSuggestions()]);
    } catch (reason) { setError(typeof reason === "string" ? reason : "Category could not be updated. Check that each identity phrase is unique."); }
    finally { setBusy(false); }
  }

  async function deleteCategory(category: Category) {
    if (category.is_system || !(await confirmAction(`Delete ${category.name}? This works only when no ledger, plan, or import record refers to it.`))) return;
    setError(""); setMessage(""); setDeleteBlocked(null);
    try { await invoke("delete_category", { id: category.id }); setMessage(`${category.name} deleted.`); await Promise.all([refresh(), refreshRulesAndSuggestions()]); }
    catch (reason) { const message = typeof reason === "string" ? reason : "The category could not be deleted."; setError(message); if (message.includes("Archive it")) setDeleteBlocked(category); }
  }

  async function archiveReferencedCategory() {
    if (!deleteBlocked) return;
    try { await invoke("archive_category", { id: deleteBlocked.id }); setMessage(`${deleteBlocked.name} archived. Existing history and plans are preserved.`); setError(""); setDeleteBlocked(null); await refresh(); }
    catch { setError("The category could not be archived."); }
  }

  async function applySuggestion(suggestion: Suggestion, categoryId?: string) {
    const key = `${suggestion.category_type}:${suggestion.match_text}`;
    setApplyingSuggestion(key); setError(""); setMessage("");
    try {
      let applied: AppliedSuggestion;
      try {
        applied = await invoke<AppliedSuggestion>("apply_import_category_suggestion", { categoryType: suggestion.category_type, matchText: suggestion.match_text, categoryId: categoryId ?? null });
      } catch (reason) {
        setError(typeof reason === "string" ? reason : "The suggestion could not be applied. Refresh and try again.");
        return;
      }
      setDismissedSuggestions((current) => new Set(current).add(key));
      setMessage(`${applied.updated_existing_category ? `Updated “${applied.category_name}” with “${applied.match_text}”` : `Added “${applied.category_name}”`}; categorized ${applied.categorized_transaction_count} existing transaction${applied.categorized_transaction_count === 1 ? "" : "s"}. Future imports will match it automatically.`);
      try {
        await Promise.all([refresh(), refreshRulesAndSuggestions()]);
      } catch {
        setError("The phrase was added, but category lists could not be refreshed. Reopen Categories to refresh them.");
      }
      focusActiveCategories();
    } finally { setApplyingSuggestion(""); }
  }

  async function toggleSuggestionReview(suggestion: Suggestion) {
    const key = `${suggestion.category_type}:${suggestion.match_text}`;
    if (reviewingSuggestion === key) {
      setReviewingSuggestion("");
      setReviewTransactions([]);
      return;
    }
    setLoadingReview(key); setError("");
    try {
      const rows = await invoke<SuggestionTransaction[]>("list_import_category_suggestion_transactions", { categoryType: suggestion.category_type, matchText: suggestion.match_text });
      setReviewTransactions(rows);
      setReviewingSuggestion(key);
    } catch (reason) { setError(typeof reason === "string" ? reason : "Transactions behind this suggestion could not be loaded."); }
    finally { setLoadingReview(""); }
  }

  const visibleSuggestions = suggestions.filter((suggestion) => {
    const key = `${suggestion.category_type}:${suggestion.match_text}`;
    return !dismissedSuggestions.has(key) && !rules.some((rule) =>
      rule.category_type === suggestion.category_type
        && normalizeCategoryText(rule.match_text) === normalizeCategoryText(suggestion.match_text));
  });

  return <section className="mx-auto max-w-5xl space-y-6">
    <header><p className="workspace-accent text-xs font-semibold uppercase tracking-[0.14em]">Finance</p><h1 className="mt-2 text-2xl font-semibold tracking-tight">Categories</h1><p className="workspace-muted mt-2 max-w-3xl text-sm">Add identifying phrases to classify matching statement lines in future imports and previously imported transactions across your accounts. Existing manual category assignments are preserved.</p></header>
    {error && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-800"><span className="mr-auto">{error}</span>{deleteBlocked && <button type="button" onClick={() => void archiveReferencedCategory()} className="rounded-md border border-rose-300 px-3 py-1.5 font-semibold hover:bg-rose-100">Archive instead</button>}</div>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    <form onSubmit={createCategory} className="workspace-panel grid gap-4 rounded-xl p-5 sm:grid-cols-2 sm:items-end">
      <label className="text-sm font-medium">Category name<input ref={categoryNameInput} aria-label="Category name" required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2" /></label>
      <label className="text-sm font-medium">Category type<select aria-label="Category type" value={categoryTypeChoice} onChange={(event) => { const value = event.target.value as Category["category_type"] | "other"; setCategoryTypeChoice(value); if (value !== "other") setCategoryType(value); else setName(""); }} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2"><option value="expense">Expense</option><option value="income">Income</option><option value="emergency">Emergency</option><option value="other">Others — create a category</option></select></label>
      {categoryTypeChoice === "other" && <label className="text-sm font-medium">Classify this category as<select aria-label="Classify this category as" value={categoryType} onChange={(event) => setCategoryType(event.target.value as Category["category_type"])} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2"><option value="expense">Expense</option><option value="income">Income</option><option value="emergency">Emergency</option></select><span className="workspace-muted mt-1 block text-xs">Enter a custom name and choose how its transactions should be classified.</span></label>}
      <label className="text-sm font-medium sm:col-span-2">Identifying phrases <span className="font-normal text-slate-500">(comma separated; required{categoryType === "emergency" ? ", matched against expense descriptions" : ""})</span><input aria-label="Identifying phrases" required value={identityTerms} onChange={(event) => setIdentityTerms(event.target.value)} placeholder="e.g. supermarket name, grocery" className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2" /></label>
      <button disabled={busy} className="justify-self-start rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 sm:col-span-2">{busy ? "Saving…" : "Add category"}</button>
    </form>
    <details ref={activeCategoriesRef} id="active-category-section" tabIndex={-1} className="workspace-panel rounded-xl p-5 sm:p-6">
      <summary className="cursor-pointer font-semibold">Active categories · {categories.length}</summary>
      <div className="mt-4">
    {categories.length ? <ul className="divide-y border-y border-slate-200">{categories.map((category) => <li key={category.id} className="workspace-row py-3 text-sm"><div className="flex flex-wrap items-center gap-3"><span className="font-medium">{category.name}</span><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs capitalize text-slate-600">{category.category_type}</span><div className="ml-auto flex gap-2"><button type="button" disabled={category.is_system} onClick={() => beginEdit(category)} className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-100 disabled:opacity-40">Edit</button><button type="button" disabled={category.is_system} onClick={() => void deleteCategory(category)} className="rounded-md border border-rose-200 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40">Delete</button></div></div>{editing?.id === category.id && <form onSubmit={saveEdit} className="mt-3 grid gap-3 rounded-lg bg-[var(--workspace-subtle-surface)] p-3 sm:grid-cols-2"><label className="text-xs font-semibold">Display name<input aria-label={`Display name for ${category.name}`} required maxLength={100} value={editingName} onChange={(event) => setEditingName(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm" /></label><label className="text-xs font-semibold">Import category type<select aria-label={`Category type for ${category.name}`} value={editingType} onChange={(event) => setEditingType(event.target.value as Category["category_type"])} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"><option value="expense">Expense</option><option value="income">Income</option></select></label><label className="text-xs font-semibold sm:col-span-2">Identifying phrases<input aria-label={`Identifying phrases for ${category.name}`} value={editingTerms} onChange={(event) => setEditingTerms(event.target.value)} placeholder="Comma separated" className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm" /></label><div className="flex gap-2 sm:col-span-2"><button disabled={busy} className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white">Save changes</button><button type="button" onClick={() => setEditing(null)} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold">Cancel</button></div></form>}</li>)}</ul> : <p className="workspace-muted rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm">No categories yet. Add categories to group statement activity and make your plans more useful.</p>}
      </div>
    </details>
    <details className="workspace-panel rounded-xl p-5 sm:p-6">
      <summary className="cursor-pointer text-lg font-semibold">Suggested categories · {suggestionsBusy ? "…" : visibleSuggestions.length}</summary>
      <div className="mt-2">
      <p className="workspace-muted mt-1 text-sm">Suggestions are based on repeated, uncategorized descriptions in finalized statement imports. Nothing changes until you approve a suggestion.</p>
      {suggestionsBusy ? <p role="status" className="workspace-muted mt-4 text-sm">Checking imported transaction descriptions…</p> : visibleSuggestions.length === 0 ? <p className="workspace-muted mt-4 rounded border border-dashed border-[var(--workspace-line)] p-4 text-sm">No suggestions yet. A phrase needs to appear in at least three uncategorized imported transactions with the same direction.</p> : <ul className="mt-4 divide-y border-y">{visibleSuggestions.map((suggestion) => { const key = `${suggestion.category_type}:${suggestion.match_text}`; const matches = categories.filter((category) => category.category_type === suggestion.category_type || (suggestion.category_type === "expense" && category.category_type === "emergency")); const nameMatches = matches.filter((category) => normalizeCategoryText(category.name) === normalizeCategoryText(suggestion.category_name)); const namedCategory = nameMatches.length === 1 ? nameMatches[0] : undefined; const selectedCategoryId = selectedSuggestionCategories[key] ?? namedCategory?.id ?? ""; const selectedCategory = matches.find((category) => category.id === selectedCategoryId); return <li key={key} className="py-3"><div className="flex flex-col gap-3 sm:flex-row sm:items-center"><div className="min-w-0 flex-1"><strong>{selectedCategory?.name ?? suggestion.category_name}</strong><span className="workspace-muted ml-2 capitalize text-xs">{suggestion.category_type}</span><p className="workspace-muted mt-1 break-words text-sm">“{suggestion.match_text}” appears in {suggestion.occurrence_count} uncategorized imported transactions.{selectedCategory ? ` It will be added as an identifying phrase to ${selectedCategory.name}.` : ""}</p></div><div className="flex flex-wrap items-end gap-2"><label className="min-w-48 text-xs font-semibold">Add phrase to existing category<select aria-label={`Existing category for ${suggestion.match_text}`} value={selectedCategoryId} onChange={(event) => setSelectedSuggestionCategories((current) => ({ ...current, [key]: event.target.value }))} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"><option value="">Create a new category</option>{matches.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><button type="button" onClick={() => void toggleSuggestionReview(suggestion)} disabled={loadingReview === key} className="w-fit rounded-md border border-[var(--workspace-line)] px-3 py-1.5 text-sm font-semibold hover:bg-[var(--workspace-subtle-surface)] disabled:cursor-wait disabled:opacity-60">{loadingReview === key ? "Loading…" : reviewingSuggestion === key ? "Hide transactions" : "Review transactions"}</button><button type="button" onClick={() => void applySuggestion(suggestion, selectedCategory?.id)} disabled={Boolean(applyingSuggestion)} className="w-fit rounded-md border border-emerald-700 px-3 py-1.5 text-sm font-semibold text-emerald-800 disabled:cursor-wait disabled:opacity-60">{applyingSuggestion === key ? "Applying…" : selectedCategory ? "Add phrase to existing category" : "Create suggested category & categorize matches"}</button></div></div>{reviewingSuggestion === key&&<div role="region" aria-label={`Transactions for ${suggestion.match_text}`} className="mt-3 rounded-lg border border-[var(--workspace-line)] bg-[var(--workspace-subtle-surface)] p-4"><p className="text-sm font-semibold">Transactions behind this recommendation ({reviewTransactions.length})</p><p className="workspace-muted mt-1 text-xs">These uncategorized statement entries matched “{suggestion.match_text}”.</p><ul className="mt-3 divide-y">{reviewTransactions.map((row)=><li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm"><span className="workspace-muted shrink-0">{row.occurred_at.slice(0,10)} · {row.account_name}</span><span className="min-w-48 flex-1 break-words">{row.description}</span><strong className="tabular-nums">{formatMoney(row.amount_minor,row.currency_code)}</strong></li>)}</ul>{reviewTransactions.length===0&&<p className="workspace-muted mt-2 text-sm">No matching transactions remain.</p>}</div>}</li>; })}</ul>}
      </div>
    </details>
  </section>;
}
