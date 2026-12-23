import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import SavingsPage from "./SavingsPage";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), accounts: vi.fn(), save: vi.fn(), writeFile: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mocks.save }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeFile: mocks.writeFile }));
vi.mock("../accounts/api/accounts", () => ({ listActiveAccounts: mocks.accounts }));

describe("SavingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.save.mockResolvedValue("C:\\Users\\Test\\savings.csv");
    mocks.writeFile.mockResolvedValue(undefined);
    localStorage.clear();
    mocks.accounts.mockResolvedValue([]);
    mocks.invoke.mockImplementation(async (command: string) => command === "list_savings_goals" ? [{ id: "goal", name: "Emergency fund", target_amount_minor: 100000, contributed_minor: 12500, currency_code: "KES", target_date: null, status: "active", account_id: null }] : command === "list_eligible_savings_transfers" ? [] : "created");
  });
  it("does not show the yield estimator while preserving savings tracking", async () => {
    render(<SavingsPage />);
    expect(await screen.findByRole("heading", { name: "Emergency fund" })).toBeInTheDocument();
    expect(screen.queryByText("Compound yield estimator")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Configure allocation engine" }));
    expect(screen.getByLabelText("Monthly allocation amount")).toBeInTheDocument();
  });
  it("shows saved progress", async () => { render(<SavingsPage />); expect(await screen.findByText(/\/ KES/)).toBeInTheDocument(); });
  it("focuses the goal portfolio after creating a goal", async () => {
    render(<SavingsPage />);
    fireEvent.change(await screen.findByLabelText("Goal name"), { target: { value: "Travel" } });
    fireEvent.change(screen.getByLabelText("Target amount (KES)"), { target: { value: "250.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save goal" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("create_savings_goal", expect.objectContaining({ request: expect.objectContaining({ name: "Travel", target_amount_minor: 25000 }) })));
    expect(document.activeElement).toBe(document.getElementById("goal-portfolio"));
  });
  it("saves the savings ledger as a CSV file", async () => {
    mocks.invoke.mockImplementation(async (command: string) => command === "list_savings_goals" ? [{ id: "goal", name: "Emergency fund", target_amount_minor: 100000, contributed_minor: 12500, currency_code: "KES", target_date: null, status: "active", account_id: null }] : command === "list_savings_contributions" ? [] : command === "list_eligible_savings_transfers" ? [] : "created");
    render(<SavingsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Ledger" }));
    fireEvent.click(await screen.findByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(mocks.writeFile).toHaveBeenCalled());
    expect(String(mocks.writeFile.mock.calls[0][0])).toMatch(/savings\.csv$/);
    expect(new TextDecoder().decode(mocks.writeFile.mock.calls[0][1])).toContain('"date","goal","source"');
    expect(await screen.findByText("Savings ledger CSV saved.")).toBeInTheDocument();
  });
  it("keeps foreign-currency goals out of the KES reserve summary", async () => {
    mocks.invoke.mockImplementation(async (command: string) => command === "list_savings_goals" ? [
      { id: "goal", name: "Emergency fund", target_amount_minor: 100000, contributed_minor: 12500, currency_code: "KES", target_date: null, status: "active", account_id: null },
      { id: "usd-goal", name: "Travel fund", target_amount_minor: 10000000, contributed_minor: 9000000, currency_code: "USD", target_date: null, status: "active", account_id: null },
    ] : command === "list_eligible_savings_transfers" ? [] : "created");
    render(<SavingsPage />);

    await screen.findByRole("heading", { name: "Travel fund" });
    const totalCard = screen.getByText("Total accumulated reserves").closest("article");
    expect(totalCard).toHaveTextContent("KES 125.00");
    expect(totalCard).not.toHaveTextContent("90,000.00");
  });
  it("records an actual contribution without invoking transaction creation", async () => {
    render(<SavingsPage />);
    fireEvent.change(await screen.findByLabelText("Contribution amount (KES)"), { target: { value: "25.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Record contribution" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("add_savings_contribution", expect.objectContaining({ request: expect.objectContaining({ goal_id: "goal", amount_minor: 2550 }) })));
    expect(mocks.invoke).not.toHaveBeenCalledWith("create_transaction", expect.anything());
  });
  it("records a savings withdrawal through the ledger-backed withdrawal command", async () => {
    mocks.invoke.mockImplementation(async (command: string) => command === "list_savings_goals" ? [{ id: "goal", name: "Emergency fund", target_amount_minor: 100000, contributed_minor: 12500, currency_code: "KES", target_date: null, status: "active", account_id: "savings" }] : command === "list_eligible_savings_transfers" ? [] : "transaction");
    render(<SavingsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw" }));
    fireEvent.change(await screen.findByLabelText("Withdrawal amount (KES)"), { target: { value: "25.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Record withdrawal" }));

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("withdraw_savings_goal", expect.objectContaining({ request: expect.objectContaining({ goal_id: "goal", amount_minor: 2550 }) })));
    expect(await screen.findByText(/recorded as an expense transaction/)).toBeInTheDocument();
  });
  it("links an existing incoming transfer as savings", async () => {
    mocks.invoke.mockImplementation(async (command: string) => command === "list_savings_goals" ? [{ id: "goal", name: "Emergency fund", target_amount_minor: 100000, contributed_minor: 0, currency_code: "KES", target_date: null, status: "active", account_id: "savings" }] : command === "list_eligible_savings_transfers" ? [{ transaction_id: "transfer", amount_minor: 5000, occurred_at: "2026-11-06T10:00:00Z", description: "Monthly transfer" }] : "created");
    render(<SavingsPage />);
    fireEvent.change(await screen.findByLabelText("Eligible transfer"), { target: { value: "transfer" } });
    fireEvent.click(screen.getByRole("button", { name: "Link selected transfer" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("add_savings_transfer", { goalId: "goal", transactionId: "transfer" }));
  });
  it("saves monthly allocation suggestions without creating financial activity", async () => {
    render(<SavingsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Configure allocation engine" }));
    fireEvent.change(await screen.findByLabelText("Monthly allocation amount"), { target: { value: "100.00" } });
    fireEvent.change(screen.getByLabelText("Allocation percentage for Emergency fund"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save monthly suggestions" }));
    expect(await screen.findByText(/Monthly suggestions saved on this device/)).toHaveTextContent(/do not create transfers/);
    expect(JSON.parse(localStorage.getItem("etracker.savings-allocation-suggestions") ?? "{}")).toEqual({ monthly_amount_minor: 10000, allocations: [{ goal_id: "goal", percentage: 100 }] });
    expect(mocks.invoke).not.toHaveBeenCalledWith("add_savings_contribution", expect.anything());
    expect(mocks.invoke).not.toHaveBeenCalledWith("create_transfer", expect.anything());
  });
});
