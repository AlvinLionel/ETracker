import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AnalyticsPage from "./AnalyticsPage";

const invoke = vi.fn();
const saveMocks = vi.hoisted(() => ({ save: vi.fn(), writeFile: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: saveMocks.save }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeFile: saveMocks.writeFile }));
const confirmMock = vi.hoisted(() => vi.fn());
vi.mock("../../shared/confirmAction", () => ({ confirmAction: (...args: unknown[]) => confirmMock(...args) }));
vi.setConfig({ testTimeout: 15000 });

const sample = {
  currencies: ["KES"],
  accounts: [{ id: "cash", name: "Cash", currency_code: "KES" }],
  categories: [{ id: "food", name: "Food", currency_code: null }],
  total_income_minor: 250000,
  total_expense_minor: 87500,
  total_refund_minor: 0,
  total_net_spending_minor:87500,
  trends: [{ period: "2026-11", income_minor: 250000, expense_minor: 87500, refund_minor:0 }],
  daily_trends: [{ period: "2026-11-01", income_minor: 250000, expense_minor: 87500, refund_minor: 0 }],
  category_breakdown: [{ category_id: "food", name: "Food", transaction_type: "expense", amount_minor: 87500 }],
  account_comparison: [{ account_id: "cash", name: "Cash", income_minor: 250000, expense_minor: 87500, refund_minor:0 }],
  recurring_expenses: [{ category_id: null, name: "Internet", transaction_type: "expense", amount_minor: 60000 }],
  unusual_expenses: [{ transaction_id: "unusual", occurred_at: "2026-11-01T10:00:00Z", description: "Utility bill", category_name: "Utilities", amount_minor: 10000, recent_average_minor: 1000, comparison_count: 3 }],
  budget_performance: [{ budget_id: "budget", name: "October Plan", starts_on: "2026-10-01", ends_on: "2026-10-31", planned_income_minor: 250000, planned_expense_minor: 100000, planned_savings_minor: 50000, actual_income_minor: 250000, actual_expense_minor: 87500, actual_savings_minor: 25000 }],
  savings_progress: [{ goal_id: "goal", name: "Reserve", target_amount_minor: 100000, contributed_minor: 25000, status: "active" }],
};

describe("AnalyticsPage", () => {
  beforeEach(() => { invoke.mockReset(); saveMocks.save.mockReset().mockResolvedValue("C:\\Users\\Test\\etracker-analytics.csv"); saveMocks.writeFile.mockReset().mockResolvedValue(undefined); confirmMock.mockReset().mockResolvedValue(true); invoke.mockImplementation((command: string) => command === "list_saved_analytics_reports" ? Promise.resolve([]) : command === "get_analytics_category_transactions" ? Promise.resolve({ items: [], total: 0 }) : Promise.resolve(sample)); });
  it("loads summaries with filters and exports reports", async () => {
    render(<AnalyticsPage />);
    expect(await screen.findByText("Daily cash flow")).toBeInTheDocument();
    expect(screen.queryByLabelText("Currency")).not.toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Period totals" })).queryByText("Refunds")).not.toBeInTheDocument();
    expect(screen.getByText("Daily cash flow").compareDocumentPosition(screen.getByText("Try a change to this period")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Savings progress").compareDocumentPosition(screen.getByText("Try a change to this period")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/Spending well above recent average/).closest("details")).not.toHaveAttribute("open");
    fireEvent.click(screen.getByText(/Spending well above recent average/));
    expect(await screen.findByText("Utility bill")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Daily income, expenses, refunds and net cash flow/ })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: /Daily income, gross expenses, refunds, and net cash flow/ })).toHaveTextContent("2026-11-01");
    expect(screen.getByRole("img", { name: "Income, gross expenses and refunds by account" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Expense category mix chart" })).toBeInTheDocument();
    expect(screen.getAllByText("Food").length).toBeGreaterThan(1);
    expect(screen.getByText("Internet")).toBeInTheDocument();
    expect(screen.getByText("Utility bill")).toBeInTheDocument();
    expect(screen.getByText("October Plan")).toBeInTheDocument();
    expect(screen.getByText("Reserve")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Additional simulated income"), { target: { value: "100" } });
    expect(screen.getByText(/New net/).parentElement).toHaveTextContent(/1,725/);
    fireEvent.change(screen.getByLabelText("Account"), { target: { value: "cash" } });
    await waitFor(() => expect(invoke).toHaveBeenLastCalledWith("get_analytics_summary", expect.objectContaining({ accountId: "cash" })));
    fireEvent.click(screen.getByRole("button", { name: "Export statement CSV" }));
    await waitFor(() => expect(saveMocks.save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: expect.stringMatching(/^etracker-analytics-\d{4}-\d{2}-\d{2}\.csv$/), filters: [{ name: "CSV spreadsheet", extensions: ["csv"] }] })));
    await waitFor(() => expect(saveMocks.writeFile).toHaveBeenCalled());
    expect(String(saveMocks.writeFile.mock.calls[0][0])).toMatch(/etracker-analytics\.csv$/);
    expect(new TextDecoder().decode(saveMocks.writeFile.mock.calls[0][1])).toContain('"trend","2026-11","income","250000","KES"');
    expect(await screen.findByRole("status")).toHaveTextContent("Analytics CSV saved.");
  });

  it("reports when the user cancels the CSV save dialog", async () => {
    saveMocks.save.mockResolvedValue(null);
    render(<AnalyticsPage />);
    await screen.findByText("Daily cash flow");
    fireEvent.click(screen.getByRole("button", { name: "Export statement CSV" }));
    expect(await screen.findByRole("status")).toHaveTextContent("CSV export cancelled; no file was written.");
    expect(saveMocks.writeFile).not.toHaveBeenCalled();
  });

  it("maps the six-month preset to an inclusive calendar range", async () => {
    render(<AnalyticsPage />);
    await screen.findByText("Daily cash flow");
    fireEvent.click(screen.getByRole("button", { name: "6 months" }));

    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const dateString = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    await waitFor(() => expect(invoke).toHaveBeenLastCalledWith("get_analytics_summary", expect.objectContaining({ from: dateString(start), to: dateString(now) })));
    expect(screen.getByRole("button", { name: "6 months" })).toHaveAttribute("aria-pressed", "true");
  });

  it("opens the transactions contributing to a category total", async () => {
    const transaction = { transaction_id: "tx-food", occurred_at: "2026-11-10T12:00:00Z", description: "Market", transaction_type: "expense", amount_minor: 2500, currency_code: "KES", account_name: "Cash" };
    invoke.mockImplementation((command: string) => command === "list_saved_analytics_reports" ? Promise.resolve([]) : command === "get_analytics_category_transactions" ? Promise.resolve({ items: [transaction], total: 1 }) : Promise.resolve(sample));
    render(<AnalyticsPage />);

    const categoryList = await screen.findByText(/Browse categories/);
    expect(categoryList.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(categoryList);
    fireEvent.click(await screen.findByRole("button", { name: "View transactions for Food (expense)" }));

    expect(await screen.findByText("Market")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Transactions for Food" })).toHaveTextContent("2026-11-10 · Cash");
    expect(screen.getByRole("region", { name: "Transactions for Food" })).toHaveTextContent("KES 25.00");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("get_analytics_category_transactions", expect.objectContaining({ categoryId: "food", limit: 50, offset: 0 })));
  });

  it("compares the selected range with an equal-length previous period", async () => {
    render(<AnalyticsPage />);
    await screen.findByText("Daily cash flow");
    fireEvent.click(screen.getByRole("button", { name: "Compare previous period" }));
    expect(await screen.findByRole("region", { name: "Comparison with previous period" })).toBeInTheDocument();
    expect(screen.getByText(/Previous range:/)).toBeInTheDocument();
    const calls = invoke.mock.calls.filter(([command]) => command === "get_analytics_summary");
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });

  it("saves the selected filters as a named report for reuse", async () => {
    const saved = { id: "saved-1", name: "Monthly review", from_date: "2026-10-01", to_date: "2026-10-31", account_id: "cash", category_id: "food", currency_code: "KES", created_at: "2026-11-12", updated_at: "2026-11-12" };
    invoke.mockImplementation((command: string) => command === "list_saved_analytics_reports" ? Promise.resolve([]) : command === "save_analytics_report" ? Promise.resolve(saved) : Promise.resolve(sample));
    render(<AnalyticsPage />);
    await screen.findByText("Daily cash flow");
    fireEvent.click(screen.getByRole("button", { name: "Save current report" }));
    fireEvent.change(screen.getByLabelText("Report name"), { target: { value: "Monthly review" } });
    fireEvent.click(screen.getByRole("button", { name: "Save report" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("save_analytics_report", { request: expect.objectContaining({ name: "Monthly review", from_date: expect.any(String), to_date: expect.any(String), currency_code: "KES" }) }));
    expect(await screen.findByRole("option", { name: "Monthly review" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete saved report" })).toBeInTheDocument();
  });

  it("restores a saved report's date and ledger filters", async () => {
    const saved = { id: "saved-2", name: "Food in October", from_date: "2026-10-01", to_date: "2026-10-31", account_id: "cash", category_id: "food", currency_code: "KES", created_at: "2026-11-12", updated_at: "2026-11-12" };
    invoke.mockImplementation((command: string) => command === "list_saved_analytics_reports" ? Promise.resolve([saved]) : Promise.resolve(sample));
    render(<AnalyticsPage />);
    await screen.findByText("Daily cash flow");
    fireEvent.change(await screen.findByRole("combobox", { name: "Saved report" }), { target: { value: "saved-2" } });
    expect(screen.getByLabelText("From date")).toHaveValue("2026-10-01");
    expect(screen.getByLabelText("To date")).toHaveValue("2026-10-31");
    expect(screen.getByLabelText("Account")).toHaveValue("cash");
    expect(screen.getByLabelText("Category")).toHaveValue("food");
    await waitFor(() => expect(invoke).toHaveBeenLastCalledWith("get_analytics_summary", expect.objectContaining({ from: "2026-10-01", to: "2026-10-31", accountId: "cash", categoryId: "food", currencyCode: "KES" })));
  });
});
