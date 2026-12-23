import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import AccountForm from "./AccountForm";
import AccountEditForm from "./AccountEditForm";
import AccountArchiveDialog from "./AccountArchiveDialog";
import { MetricCard } from "../../shared/ui/MetricCard";
import { StatusChip } from "../../shared/ui/StatusChip";
import { formatMoney } from "../../shared/formatMoney";
import { useAccounts } from "./hooks/useAccounts";
import type { Account, AccountType, CreateAccountInput, UpdateAccountInput } from "./types";
import { serializeCsv } from "../analytics/csv";
import { saveTextFile } from "../../shared/saveTextFile";
import { focusAndScrollTo } from "../../shared/focusAndScrollTo";
import { CURRENCY_OPTIONS, DEFAULT_SUPPORTED_CURRENCIES } from "../../shared/currencies";

type AccountImportDraft = { row: number; name: string; account_type: AccountType; account_type_detail: string | null; institution_name: string; currency_code: string; opening_balance: string; balance_date: string; selected: boolean; issue: string; created: boolean };
type Preferences = { subscription_reminders_enabled: boolean; subscription_reminder_days: number; android_subscription_notifications_enabled: boolean; theme: "system" | "light" | "dark"; grid_opacity: number; row_density: "compact" | "standard" | "comfortable"; supported_currencies: string[] };
function parseAccountAmount(value: string): number | null {
    const normalized = value.trim().replace(/[,$\s]/g, "").replace(/^[A-Za-z]{3}/, "");
    if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
    const [whole, fraction = ""] = normalized.split(".");
    const minor = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
    return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}
function importedAccountType(value: string): AccountType {
    const normalized = value.trim().toLowerCase().replace(/[_-]+/g, " ");
    if (/mobile|m pesa|mpesa|wallet|e.?money/.test(normalized)) return "mobile_money";
    if (/bank|checking|current|savings/.test(normalized)) return "bank";
    if (/cash/.test(normalized)) return "cash";
    return "other";
}
function normalizeAccountDate(value: string): string {
    const trimmed = value.trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    const local = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
    const year = iso ? Number(iso[1]) : local ? Number(local[3]) : 0;
    const month = iso ? Number(iso[2]) : local ? Number(local[2]) : 0;
    const day = iso ? Number(iso[3]) : local ? Number(local[1]) : 0;
    if (!year || !month || !day) return "";
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
        ? `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
        : "";
}

const accountTypeLabels = {
    mobile_money: "Mobile Money",
    bank: "Bank",
    cash: "Cash",
    other: "Other",
};

function accountTypeLabel(account: Pick<Account, "account_type" | "account_type_detail">) {
    return account.account_type === "other" && account.account_type_detail?.trim()
        ? account.account_type_detail
        : accountTypeLabels[account.account_type];
}

export default function AccountsPage() {
    const {
        accounts, archivedAccounts, isLoading, isArchivedLoading, isMutating, error, loadError, archivedLoadError,
        refresh, refreshArchived, create, update, archive, reactivate, getBalance,
    } = useAccounts();

    const [isCreateFormOpen, setIsCreateFormOpen] = useState(false);
    const [editingAccount, setEditingAccount] = useState<Account | null>(null);
    const [showArchived, setShowArchived] = useState(false);
    const [archivingAccount, setArchivingAccount] = useState<Account | null>(null);
    const [archiveBalance, setArchiveBalance] = useState<number | null>(null);
    const [isBalanceLoading, setIsBalanceLoading] = useState(false);
    const [archiveError, setArchiveError] = useState<string | null>(null);
    const [accountImportFile, setAccountImportFile] = useState<File | null>(null);
    const [accountImportBytes, setAccountImportBytes] = useState<number[]>([]);
    const [accountImportSheets, setAccountImportSheets] = useState<string[]>([]);
    const [accountImportSheet, setAccountImportSheet] = useState("");
    const [accountImportRows, setAccountImportRows] = useState<AccountImportDraft[]>([]);
    const [accountImportError, setAccountImportError] = useState("");
    const [accountImportMessage, setAccountImportMessage] = useState("");
    const [isImportingAccounts, setIsImportingAccounts] = useState(false);
    const [accountBalances, setAccountBalances] = useState<Record<string, number>>({});
    const [selectedAccountId, setSelectedAccountId] = useState("");
    const [portfolioExportError, setPortfolioExportError] = useState("");
    const [portfolioExportMessage, setPortfolioExportMessage] = useState("");
    const [portfolioExportBusy, setPortfolioExportBusy] = useState(false);
    const [focusAccountId, setFocusAccountId] = useState("");
    const [preferences, setPreferences] = useState<Preferences | null>(null);
    const [currencySelection, setCurrencySelection] = useState<string[]>(DEFAULT_SUPPORTED_CURRENCIES);
    const [currencyToAdd, setCurrencyToAdd] = useState("");
    const [preferencesError, setPreferencesError] = useState("");
    const [preferencesMessage, setPreferencesMessage] = useState("");
    const [savingCurrencies, setSavingCurrencies] = useState(false);

    useEffect(() => {
        invoke<Preferences>("get_user_preferences")
            .then((saved) => {
                setPreferences(saved);
                setCurrencySelection(saved.supported_currencies);
            })
            .catch(() => setPreferencesError("Currency preferences could not be loaded. New accounts will remain KES-only until preferences are available."));
    }, []);

    useEffect(() => {
        if (!focusAccountId || !accounts.some((account) => account.id === focusAccountId)) return;
        focusAndScrollTo(`account-${focusAccountId}`);
        setFocusAccountId("");
    }, [accounts, focusAccountId]);

    useEffect(() => {
        let active = true;
        Promise.all(accounts.map(async (account) => {
            try { return [account.id, await getBalance(account.id)] as const; }
            catch { return [account.id, null] as const; }
        })).then((entries) => { if (active) setAccountBalances(Object.fromEntries(entries.filter((entry): entry is readonly [string, number] => entry[1] !== null))); });
        if (!selectedAccountId && accounts[0]) setSelectedAccountId(accounts[0].id);
        if (selectedAccountId && !accounts.some((account) => account.id === selectedAccountId)) setSelectedAccountId(accounts[0]?.id ?? "");
        return () => { active = false; };
    }, [accounts, getBalance, selectedAccountId]);

    const portfolioCurrency = "KES";
    const portfolioBalanceMinor = accounts
        .filter((account) => account.currency_code === portfolioCurrency)
        .reduce((sum, account) => sum + (accountBalances[account.id] ?? 0), 0);

    async function exportPortfolioCsv() {
        setPortfolioExportBusy(true);
        setPortfolioExportError("");
        setPortfolioExportMessage("");
        try {
            const asOf = new Date().toISOString();
            const rows = await Promise.all(accounts.map(async (account) => [account, await getBalance(account.id)] as const));
            const csv = serializeCsv([
                ["account", "type", "institution", "currency", "balance_minor", "balance_as_of"],
                ...rows.map(([account, balance]) => [account.name, accountTypeLabel(account), account.institution_name ?? "", account.currency_code, String(balance), asOf]),
            ], [0, 1, 2, 3]);
            const result = await saveTextFile(csv, `etracker-account-portfolio-${new Date().toISOString().slice(0, 10)}.csv`, "CSV spreadsheet", "csv");
            setPortfolioExportMessage(result === "saved" ? "Account portfolio CSV saved." : "CSV export cancelled; no file was written.");
        } catch {
            setPortfolioExportError("Portfolio CSV could not be saved. Check account data and the selected location, then try again.");
        } finally {
            setPortfolioExportBusy(false);
        }
    }

    async function handleCreateAccount(request: CreateAccountInput) {
        const account = await create(request);
        setIsCreateFormOpen(false);
        setShowArchived(false);
        setSelectedAccountId(account.id);
        setFocusAccountId(account.id);
    }

    async function saveSupportedCurrencies() {
        if (!preferences || !currencySelection.includes("KES")) {
            setPreferencesError("Keep KES enabled as the base currency.");
            return;
        }
        setSavingCurrencies(true);
        setPreferencesError("");
        setPreferencesMessage("");
        try {
            const updated = { ...preferences, supported_currencies: currencySelection };
            await invoke("set_user_preferences", { preferences: updated });
            setPreferences(updated);
            setPreferencesMessage("Supported currencies saved. Existing accounts and amounts are unchanged.");
        } catch {
            setPreferencesError("Supported currencies could not be saved. Please try again.");
        } finally {
            setSavingCurrencies(false);
        }
    }

    async function handleUpdateAccount(request: UpdateAccountInput) {
        if (!editingAccount) return;

        await update(editingAccount.id, request);
        setEditingAccount(null);
        setSelectedAccountId(editingAccount.id);
        setFocusAccountId(editingAccount.id);
    }

    async function handleOpenArchiveDialog(account: Account) {
        setArchivingAccount(account);
        setArchiveBalance(null);
        setArchiveError(null);
        setIsBalanceLoading(true);

        try {
            const balance = await getBalance(account.id);
            setArchiveBalance(balance);
        } catch {
            setArchiveError("Unable to retrieve the account balance. Please try again.");
        } finally {
            setIsBalanceLoading(false);
        }
    }

    async function handleConfirmArchive() {
        if (!archivingAccount || archiveBalance === null) return;

        setArchiveError(null);

        try {
            await archive(archivingAccount.id, archiveBalance);
            setArchivingAccount(null);
            setArchiveBalance(null);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);

            if (message.toLowerCase().includes("balance changed")) {
                try {
                    const latestBalance = await getBalance(archivingAccount.id);
                    setArchiveBalance(latestBalance);
                    setArchiveError("The balance changed after your review. Please review the updated balance before confirming again.",);
                } catch {
                    setArchiveError("The balance changed, but the latest balance could not be retrieved. Please try again.",);
                }
            } else {
                setArchiveError(message);
            }
        }
    }
    async function handleShowArchived() {
        setShowArchived(true);

        try {
            await refreshArchived();
        } catch {
            // The hook already stores the loading error.
        }
    }
    async function handleReactivate(accountId: string) {
        try {
            await reactivate(accountId);
        } catch {
            // The hook already stores the operation error.
        }
    }

    function applyAccountImportRows(rows: string[][], fileName: string) {
        if (rows.length < 2) throw new Error("The account list needs a header row and at least one data row.");
        const headers = rows[0].map((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
        const nameIndex = headers.findIndex((value) => /^(account )?name$|account label/.test(value));
        if (nameIndex < 0) throw new Error("Account-list import needs an Account Name column. Account numbers are not stored by ETracker.");
        const typeIndex = headers.findIndex((value) => /account type|product type|^type$/.test(value));
        const institutionIndex = headers.findIndex((value) => /institution|provider|bank name|mobile network/.test(value));
        const balanceIndex = headers.findIndex((value) => /opening balance|current balance|balance/.test(value));
        const dateIndex = headers.findIndex((value) => /as of|opening date|balance date|effective date/.test(value));
        const currencyIndex = headers.findIndex((value) => /^currency|currency code/.test(value));
        const seen = new Set(accounts.map((item) => `${item.name.trim().toLowerCase()}|${(item.institution_name ?? "").trim().toLowerCase()}`));
        const imported = rows.slice(1).flatMap((row, index) => {
            const name = row[nameIndex]?.trim() ?? "";
            const rawType = typeIndex < 0 ? "" : row[typeIndex]?.trim() ?? "";
            const account_type = importedAccountType(rawType);
            const account_type_detail = account_type === "other" ? rawType : null;
            const institution_name = institutionIndex < 0 ? "" : row[institutionIndex]?.trim() ?? "";
            const opening_balance = balanceIndex < 0 ? "" : row[balanceIndex]?.trim() ?? "";
            const rawDate = dateIndex < 0 ? "" : row[dateIndex]?.trim() ?? "";
            const balance_date = normalizeAccountDate(rawDate);
            if (!name && !opening_balance) return [];
            let issue = !name ? "Account name is missing." : "";
            if (!issue && account_type === "other" && !account_type_detail) issue = "Specify the account type for this Other account.";
            const rawCurrency = currencyIndex < 0 ? "KES" : row[currencyIndex]?.trim().toUpperCase() || "KES";
            const currency_code = ["KSH", "KSHS"].includes(rawCurrency) ? "KES" : rawCurrency;
            if (!issue && !currencySelection.includes(currency_code)) issue = `Currency ${currency_code} is not enabled in Supported currencies.`;
            if (!issue && opening_balance) {
                const amount = parseAccountAmount(opening_balance);
                if (amount === null) issue = "Opening balance must be a non-negative amount with at most two decimal places.";
                else if (amount > 0 && !balance_date) issue = "Use a valid balance date (YYYY-MM-DD or DD/MM/YYYY) to import an opening balance.";
            }
            const key = `${name.toLowerCase()}|${institution_name.toLowerCase()}`;
            const duplicate = Boolean(name && seen.has(key));
            if (!issue && duplicate) issue = "An account with this name and institution already exists or appears earlier in this file; review it in Accounts instead.";
            if (name) seen.add(key);
            return [{ row: index + 2, name, account_type, account_type_detail, institution_name, currency_code, opening_balance, balance_date, selected: !issue, issue, created: false }];
        });
        if (!imported.length) throw new Error("No account rows were found in this file.");
        setAccountImportRows(imported);
        setAccountImportMessage(`${imported.length} account rows loaded from ${fileName} for review. Duplicates and unsupported values are excluded.`);
        setAccountImportError("");
    }

    async function loadAccountImportFile(file: File | null) {
        setAccountImportFile(file); setAccountImportRows([]); setAccountImportSheets([]); setAccountImportSheet(""); setAccountImportError(""); setAccountImportMessage("");
        if (!file) return;
        if (file.size > 25 * 1024 * 1024) { setAccountImportFile(null); setAccountImportError("Account files must be 25 MiB or smaller."); return; }
        try {
            const extension = file.name.split(".").pop()?.toLowerCase();
            if (extension === "csv") applyAccountImportRows(await invoke<string[][]>("csv_rows", { contents: await file.text() }), file.name);
            else if (["xls", "xlsx"].includes(extension ?? "")) {
                const bytes = Array.from(new Uint8Array(await file.arrayBuffer())); setAccountImportBytes(bytes);
                const sheets = await invoke<string[]>("xlsx_sheet_names", { contents: bytes });
                if (!sheets.length) throw new Error("This workbook does not contain a readable worksheet.");
                setAccountImportSheets(sheets); setAccountImportSheet(sheets[0]);
            } else throw new Error("Choose a CSV or Excel account list (.xls or .xlsx).");
        } catch (reason) { setAccountImportError(reason instanceof Error ? reason.message : String(reason)); }
    }

    async function loadAccountImportSheet() {
        try {
            if (!accountImportFile) throw new Error("Choose an account-list workbook first.");
            const rows = await invoke<string[][]>("xlsx_rows", { contents: accountImportBytes, sheetName: accountImportSheet, headerRow: 1 });
            applyAccountImportRows(rows, accountImportFile.name);
        } catch (reason) { setAccountImportError(reason instanceof Error ? reason.message : String(reason)); }
    }

    async function createImportedAccounts() {
        const selected = accountImportRows.filter((row) => row.selected && !row.issue && !row.created);
        if (!selected.length) { setAccountImportError("Select at least one valid account row to import."); return; }
        setIsImportingAccounts(true); setAccountImportError(""); setAccountImportMessage("");
        let created = 0;
        let firstCreatedAccountId = "";
        const failed: string[] = [];
        for (const row of selected) {
            try {
                const amount = row.opening_balance ? parseAccountAmount(row.opening_balance) : 0;
                const account = await create({ name: row.name, account_type: row.account_type, account_type_detail: row.account_type_detail, institution_name: row.institution_name || null, currency_code: row.currency_code, notes: null, opening_balance: amount && amount > 0 ? { amount_minor: amount, occurred_at: `${row.balance_date}T00:00:00Z` } : null });
                if (!firstCreatedAccountId) firstCreatedAccountId = account.id;
                created += 1;
                setAccountImportRows((current) => current.map((item) => item.row === row.row ? { ...item, selected: false, created: true, issue: "Imported" } : item));
            } catch (reason) {
                const message = typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "Could not create account.";
                failed.push(`Row ${row.row}: ${message}`);
                setAccountImportRows((current) => current.map((item) => item.row === row.row ? { ...item, selected: false, issue: message } : item));
            }
        }
        setIsImportingAccounts(false);
        setAccountImportMessage(`${created} account${created === 1 ? "" : "s"} imported${failed.length ? `; ${failed.length} need attention` : ""}.`);
        if (firstCreatedAccountId) {
            setSelectedAccountId(firstCreatedAccountId);
            setFocusAccountId(firstCreatedAccountId);
        }
        if (failed.length) setAccountImportError(failed.join(" "));
    }

    return (
        <div className="accounts-screen space-y-5">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                <div>
                    <div className="flex flex-wrap items-center gap-3"><h1 className="text-3xl font-semibold tracking-tight text-slate-900">Accounts &amp; Balance Portfolio</h1><StatusChip tone="positive">{accounts.length} sources</StatusChip></div>
                    <p className="workspace-muted mt-2 max-w-2xl text-sm leading-6">Consolidated balances across your active cash, mobile-money, and bank accounts.</p>
                </div>

                <div className="flex flex-wrap gap-2">
                    {!showArchived && <button type="button" onClick={() => void exportPortfolioCsv()} disabled={isLoading || portfolioExportBusy || accounts.length === 0}
                        className="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:border-emerald-700/50 hover:bg-emerald-50/70 hover:text-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700/30 disabled:cursor-not-allowed disabled:opacity-50">{portfolioExportBusy ? "Saving CSV…" : "Export portfolio CSV"}</button>}
                    <button type="button" onClick={showArchived ? () => setShowArchived(false) : handleShowArchived}
                        aria-pressed={showArchived}
                        className="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700/30">
                        {showArchived ? "Active accounts" : "Archived accounts"}
                    </button>

                    <button type="button" onClick={() => setIsCreateFormOpen(true)} disabled={isMutating}
                        className="inline-flex items-center justify-center gap-2 rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-50">
                        <span className="text-lg leading-none">+</span> New account
                    </button>
                </div>
            </div>
            {portfolioExportError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{portfolioExportError}</p>}
            {portfolioExportMessage && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{portfolioExportMessage}</p>}
            {preferencesError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{preferencesError}</p>}
            {preferencesMessage && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{preferencesMessage}</p>}

            <details className="workspace-panel rounded-xl p-5">
                <summary className="cursor-pointer font-semibold">Supported currencies</summary>
                <p className="workspace-muted mt-2 text-sm">Choose which currencies are available when creating accounts. Existing accounts retain their currency. KES is required as the base currency; balances are not automatically converted.</p>
                {preferences ? <>
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                        <label className="block min-w-52 flex-1 text-sm">Add a currency
                            <select aria-label="Add supported currency" value={currencyToAdd} onChange={(event) => setCurrencyToAdd(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2">
                                <option value="">Choose a currency…</option>
                                {CURRENCY_OPTIONS.filter(({ code }) => !currencySelection.includes(code)).map(({ code, name }) => <option key={code} value={code}>{name} ({code})</option>)}
                            </select>
                        </label>
                        <button type="button" disabled={!currencyToAdd} onClick={() => { setCurrencySelection((current) => current.includes(currencyToAdd) ? current : [...current, currencyToAdd]); setCurrencyToAdd(""); }} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium disabled:opacity-50">Add currency</button>
                    </div>
                    <ul aria-label="Currently supported currencies" className="mt-3 flex flex-wrap gap-2">
                        {currencySelection.map((code) => {
                            const currency = CURRENCY_OPTIONS.find((item) => item.code === code);
                            return <li key={code} className="flex items-center gap-2 rounded-md bg-slate-100 px-3 py-2 text-sm"><span>{currency?.name ?? code} ({code})</span>{code !== "KES" && <button type="button" aria-label={`Remove ${code}`} onClick={() => setCurrencySelection((current) => current.filter((item) => item !== code))} className="font-semibold text-rose-700">Remove</button>}</li>;
                        })}
                    </ul>
                    <button type="button" disabled={savingCurrencies || currencySelection.length === preferences.supported_currencies.length && currencySelection.every((currency) => preferences.supported_currencies.includes(currency))} onClick={() => void saveSupportedCurrencies()} className="mt-4 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium disabled:opacity-50">
                        {savingCurrencies ? "Saving currencies…" : "Save supported currencies"}
                    </button>
                </> : <p role="status" className="mt-3 text-sm text-slate-500">Loading currency preferences…</p>}
            </details>

            {!showArchived && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <MetricCard label="Total portfolio assets" value={formatMoney(portfolioBalanceMinor, portfolioCurrency)} detail="KES accounts only; other currencies shown per account" />
                <MetricCard label="Active accounts" value={String(accounts.length)} />
                <MetricCard label="Mobile money & wallets" value={String(accounts.filter((account) => account.account_type === "mobile_money").length)} />
                <MetricCard label="Bank & cash accounts" value={String(accounts.filter((account) => account.account_type !== "mobile_money").length)} />
            </div>}

            {!showArchived && (
                <details className="workspace-panel rounded-lg p-4">
                    <summary className="cursor-pointer text-sm font-semibold">Import account list</summary>
                    <div className="mt-4 space-y-4">
                    <div>
                        <h2 className="font-semibold">Import an account list</h2>
                        <p className="workspace-muted mt-1 text-sm">
                            Review CSV or Excel account details before importing. Currency must be enabled above.
                            Account numbers are never retained; exact name and institution duplicates are skipped.
                        </p>
                    </div>

                    <label className="block max-w-xl text-sm font-medium">
                        Account list file
                        <input
                            aria-label="Account list file"
                            type="file"
                            accept=".csv,.xls,.xlsx"
                            onChange={(event) => void loadAccountImportFile(event.target.files?.[0] ?? null)}
                            className="mt-1 block w-full text-sm"
                        />
                    </label>

                    {accountImportSheets.length > 0 && (
                        <div className="flex flex-wrap items-end gap-3">
                            <label className="text-sm font-medium">
                                Worksheet
                                <select
                                    aria-label="Account worksheet"
                                    value={accountImportSheet}
                                    onChange={(event) => setAccountImportSheet(event.target.value)}
                                    className="mt-1 block min-w-64 rounded-md border border-slate-300 bg-white px-3 py-2"
                                >
                                    {accountImportSheets.map((sheet) => <option key={sheet}>{sheet}</option>)}
                                </select>
                            </label>
                            <button type="button" onClick={() => void loadAccountImportSheet()} className="rounded-md border border-slate-300 px-3 py-2 text-sm">
                                Load worksheet
                            </button>
                        </div>
                    )}

                    {accountImportError && <p role="alert" className="text-sm text-rose-700">{accountImportError}</p>}
                    {accountImportMessage && <p role="status" className="text-sm text-emerald-800">{accountImportMessage}</p>}

                    {accountImportRows.length > 0 && (
                        <>
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[760px] text-left text-sm">
                                    <caption className="sr-only">Account rows imported for user review</caption>
                                    <thead className="border-b text-xs uppercase text-slate-500">
                                        <tr>
                                            <th className="p-2">Import</th>
                                            <th className="p-2">Account</th>
                                            <th className="p-2">Type</th>
                                            <th className="p-2">Institution</th>
                                            <th className="p-2">Currency</th>
                                            <th className="p-2 text-right">Opening balance</th>
                                            <th className="p-2">Balance date</th>
                                            <th className="p-2">Review</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {accountImportRows.map((row) => (
                                            <tr key={row.row} className="border-b">
                                                <td className="p-2">
                                                    <input
                                                        aria-label={`Import account row ${row.row}`}
                                                        type="checkbox"
                                                        checked={row.selected}
                                                        disabled={Boolean(row.issue) || row.created || isImportingAccounts}
                                                        onChange={(event) => setAccountImportRows((current) => current.map((item) => item.row === row.row ? { ...item, selected: event.target.checked } : item))}
                                                    />
                                                </td>
                                                <td className="p-2">{row.name || "—"}</td>
                                                <td className="p-2">{row.account_type_detail || accountTypeLabels[row.account_type]}</td>
                                                <td className="p-2">{row.institution_name || "—"}</td>
                                                <td className="p-2">{row.currency_code}</td>
                                                <td className="p-2 text-right">{row.opening_balance || "—"}</td>
                                                <td className="p-2">{row.balance_date || "—"}</td>
                                                <td className="p-2">{row.issue || "Ready"}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <button
                                type="button"
                                disabled={isImportingAccounts || isMutating || !accountImportRows.some((row) => row.selected && !row.issue)}
                                onClick={() => void createImportedAccounts()}
                                className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                            >
                                {isImportingAccounts ? "Importing accounts…" : "Create selected accounts"}
                            </button>
                        </>
                    )}
                    </div>
                </details>
            )}

            {showArchived
                ? (
                    <div className="workspace-panel overflow-hidden rounded-xl">
                        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                            <h3 className="font-semibold text-slate-800"> Archived accounts </h3>
                            <span className="text-xs text-slate-500">
                                {archivedAccounts.length}{" "}
                                {archivedAccounts.length === 1 ? "account" : "accounts"}
                            </span>
                        </div>

                        {isArchivedLoading
                            ? (
                                <p className="p-8 text-center text-sm text-slate-500"> Loading archived accounts... </p>)
                            : archivedLoadError
                                ? (
                                    <div className="p-8 text-center">
                                        <p className="text-sm text-red-600"> {archivedLoadError} </p>
                                        <button type="button" onClick={() => void refreshArchived().catch(() => { })}
                                            className="mt-3 text-sm font-medium text-emerald-700 hover:underline">
                                            Try again
                                        </button>
                                    </div>)
                                : archivedAccounts.length === 0
                                    ? (
                                        <p className="p-10 text-center text-sm text-slate-500">No archived accounts. </p>)
                                    : (
                                        <div className="divide-y divide-slate-100">
                                            {archivedAccounts.map((account) => (
                                                <div key={account.id} className="workspace-row flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                                                    <div className="min-w-0">
                                                        <h4 className="truncate text-sm font-semibold text-slate-800"> {account.name} </h4>
                                                        <p className="mt-1 text-xs text-slate-500">
                                                            {accountTypeLabel(account)}
                                                            {account.institution_name ? ` · ${account.institution_name}` : ""}
                                                        </p>
                                                        <p className="mt-1 text-xs text-slate-400">
                                                            Archived{" "}
                                                            {account.archived_at ? new Date(account.archived_at).toLocaleDateString() : ""}
                                                        </p>
                                                    </div>
                                                    <button type="button" onClick={() => void handleReactivate(account.id)} disabled={isMutating}
                                                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                                                        Reactivate
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                    </div>)
                : isLoading
                    ? (
                        <div className="workspace-panel rounded-xl p-10 text-center">
                            <p className="text-sm text-slate-500"> Loading your accounts... </p>
                        </div>)
                    : loadError
                        ? (
                            <div className="workspace-panel workspace-error-panel rounded-xl p-8">
                                <h3 className="font-semibold text-red-700"> Unable to load accounts </h3>
                                <p className="mt-2 text-sm text-slate-600">{loadError}</p>
                                    <button type="button" onClick={() => void refresh().catch(() => { })}
                                    className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700">
                                    Try again
                                </button>
                            </div>)
                        : accounts.length === 0
                            ? (
                                <div className="workspace-panel flex min-h-72 flex-col items-center justify-center rounded-xl border-dashed border-slate-300 px-6 py-12 text-center">
                                    <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-xl text-slate-500"> + </div>
                                    <h3 className="text-base font-semibold text-slate-800"> No active accounts </h3>
                                    <p className="mt-2 max-w-md text-sm leading-6 text-slate-500"> Add an account to start managing your finances, or view your archived accounts. </p>
                                    <button type="button" onClick={() => setIsCreateFormOpen(true)}
                                        className="mt-5 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-800">
                                        Create an account
                                    </button>
                                </div>)
                            : (
                                <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.8fr)_minmax(18rem,0.9fr)]">
                                    <div className="space-y-4">
                                        {(["mobile_money", "bank", "cash", "other"] as const).map((type) => {
                                            const grouped = accounts.filter((account) => account.account_type === type);
                                            if (!grouped.length) return null;
                                            return <section key={type} className="workspace-panel overflow-hidden rounded-lg">
                                                <div className="flex items-center bg-slate-50 px-4 py-3"><h3 className="text-sm font-semibold uppercase tracking-[0.08em]">{type === "mobile_money" ? "Mobile money & wallets" : type === "bank" ? "Core commercial banking" : type === "cash" ? "Cash accounts" : "Other accounts"}</h3></div>
                                                <div className="divide-y divide-slate-100">{grouped.map((account) => <div id={`account-${account.id}`} tabIndex={-1} key={account.id} className={`workspace-row flex flex-wrap items-center justify-between gap-4 px-4 py-4 ${selectedAccountId === account.id ? "bg-violet-50/70" : ""}`}>
                                                    <button type="button" onClick={() => setSelectedAccountId(account.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                                                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-violet-50 text-violet-800">{type === "mobile_money" ? "M" : type === "bank" ? "B" : type === "cash" ? "C" : "A"}</span>
                                                        <span className="min-w-0"><strong className="block truncate text-base">{account.name}</strong><span className="workspace-muted block truncate font-mono text-xs">{accountTypeLabel(account)}{account.institution_name ? ` · ${account.institution_name}` : ""}</span></span>
                                                    </button>
                                                    <div className="text-right"><strong className="block font-mono text-lg tabular-nums">{accountBalances[account.id] === undefined ? "Balance unavailable" : formatMoney(accountBalances[account.id], account.currency_code)}</strong><span className="workspace-muted text-xs">{account.currency_code}</span></div>
                                                    <div className="flex w-full justify-end gap-2 xl:w-auto">
                                                        <button type="button" onClick={() => setEditingAccount(account)} disabled={isMutating} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium">Edit</button>
                                                        <button type="button" onClick={() => void handleOpenArchiveDialog(account)} disabled={isMutating} className="rounded-md border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700 transition-colors hover:border-rose-400 hover:bg-rose-50 hover:text-rose-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600/30 disabled:cursor-not-allowed disabled:opacity-50">Archive</button>
                                                    </div>
                                                </div>)}</div>
                                            </section>;
                                        })}
                                    </div>
                                    <AccountInspector account={accounts.find((account) => account.id === selectedAccountId) ?? null} balance={accountBalances[selectedAccountId]} />
                                </div>
                            )}

            {isCreateFormOpen && (
                <AccountForm supportedCurrencies={preferences?.supported_currencies ?? DEFAULT_SUPPORTED_CURRENCIES} isSubmitting={isMutating} error={error} onSubmit={handleCreateAccount} onCancel={() => setIsCreateFormOpen(false)} />
            )}

            {editingAccount && (
                <AccountEditForm account={editingAccount} isSubmitting={isMutating} error={error} onSubmit={handleUpdateAccount} onCancel={() => setEditingAccount(null)} />
            )}

            {archivingAccount && (
                <AccountArchiveDialog account={archivingAccount} balanceMinor={archiveBalance} isLoading={isBalanceLoading} isSubmitting={isMutating} error={archiveError}
                    onConfirm={handleConfirmArchive}
                    onCancel={() => {
                        if (isMutating) return;
                        setArchivingAccount(null);
                        setArchiveBalance(null);
                        setArchiveError(null);
                    }}
                />
            )}
        </div>
    );
}

function AccountInspector({ account, balance }: { account: Account | null; balance: number | undefined }) {
    return <aside className="workspace-panel space-y-4 rounded-lg p-4 xl:sticky xl:top-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.08em]">Account inspector</h2>
            <StatusChip tone={account ? "positive" : "neutral"}>{account ? "Active" : "Select account"}</StatusChip>
        </div>
        {account ? <>
            <div className="rounded-md bg-slate-50 p-4">
                <p className="workspace-muted text-xs uppercase tracking-[0.08em]">{account.institution_name || accountTypeLabel(account)}</p>
                <h3 className="mt-2 text-xl font-semibold">{account.name}</h3>
                <p className="mt-4 font-mono text-2xl font-semibold tabular-nums">{balance === undefined ? "Balance unavailable" : formatMoney(balance, account.currency_code)}</p>
                <p className="workspace-muted mt-1 text-xs">{account.currency_code} current balance</p>
            </div>
            <dl className="space-y-3 text-sm">
                <div className="flex justify-between gap-3"><dt className="workspace-muted">Account type</dt><dd>{accountTypeLabel(account)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="workspace-muted">Created</dt><dd className="font-mono text-xs">{new Date(account.created_at).toLocaleDateString()}</dd></div>
            </dl>
            {account.notes && <p className="workspace-muted border-t border-slate-200 pt-3 text-sm">{account.notes}</p>}
            <p className="workspace-muted border-t border-slate-200 pt-3 text-xs">Balances are calculated from the local posted ledger. Connection, yield, and historical balance data are not available for this account.</p>
        </> : <p className="workspace-muted text-sm">Choose an active account to inspect its local balance and details.</p>}
    </aside>;
}
