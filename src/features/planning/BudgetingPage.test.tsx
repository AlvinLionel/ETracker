import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import BudgetingPage from "./BudgetingPage";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), categories: vi.fn(), save: vi.fn(), writeFile: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mocks.save }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeFile: mocks.writeFile }));
vi.mock("../transactions/api/transactions", () => ({ listActiveCategories: mocks.categories }));

describe("BudgetingPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.save.mockResolvedValue("C:\\Users\\Test\\budget.csv");
    mocks.writeFile.mockResolvedValue(undefined);
    mocks.categories.mockImplementation(async (type: string) => type === "expense" ? [{ id: "food", name: "Food", category_type: "expense" }] : []);
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "list_budget_templates") return [{ id: "template", name: "Household", currency_code: "KES" }];
      if (command === "list_budget_periods") return [{ id: "budget", name: "Household — 2026-11", currency_code: "KES", starts_on: "2026-11-01", ends_on: "2026-11-30" }];
      if (command === "get_budget_period_items") return [{ id: "line", item_type: "expense", category_id: "food", label: "Food", planned_minor: 25000, actual_minor: 8000 }];
      if (command === "get_budget_period_totals") return { actual_income_minor: 30000, actual_expense_minor: 8000, actual_savings_minor: 5000, unallocated_minor: 9999 };
      if (command === "list_budget_template_items") return [{ item_type: "expense", category_id: "food", label: "Food", amount_minor: 25000 }];
      if (command === "csv_rows") return [["Category", "Planned Amount", "Type"], ["Food", "250.00", "expense"]];
      return "created";
    });
  });

  it("shows actual spending against the copied monthly plan", async () => {
    render(<BudgetingPage />);
    expect(await screen.findByRole("heading", { name: "3. Review monthly plan and actuals" })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: /Monthly financial plan with posted actuals/ })).toBeInTheDocument();
    expect(await screen.findByText("Food", { selector: "td" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Food actual against plan" })).toHaveAttribute("aria-valuenow", "32");
    expect(screen.getAllByText(/80\.00/)).toHaveLength(4);
    expect(screen.getAllByText(/170\.00/)).toHaveLength(2);
    expect(screen.getAllByText("Unallocated actual")).toHaveLength(2);
    expect(screen.getAllByText(/99\.99/)).toHaveLength(2);
  });

  it("presents template, monthly-plan, and review steps with matching shortcuts", async () => {
    render(<BudgetingPage />);

    expect(await screen.findByRole("heading", { name: "1. Create a reusable template" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "2. Create a monthly budget" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "3. Review monthly plan and actuals" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create or edit template" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create monthly plan" })).toBeInTheDocument();
  });

  it("lets users remove template items without allowing an empty template", async () => {
    render(<BudgetingPage />);
    await screen.findByRole("heading", { name: "1. Create a reusable template" });

    fireEvent.click(screen.getByRole("button", { name: "Add planned item" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove planned item 2" }));

    expect(screen.queryByLabelText("Item label 2")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove planned item 1" })).toBeDisabled();
  });

  it("keeps budget-plan import collapsed until requested", async () => {
    render(<BudgetingPage />);
    const summary = await screen.findByText("Import a budget plan");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    expect(screen.getByLabelText("Budget plan file")).not.toBeVisible();
    fireEvent.click(summary);
    expect(screen.getByLabelText("Budget plan file")).toBeInTheDocument();
  });

  it("saves the selected monthly plan as a CSV file", async () => {
    render(<BudgetingPage />);
    expect(await screen.findByText("Food", { selector: "td" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2026-12" } });
    fireEvent.click(await screen.findByRole("button", { name: "Export this plan" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "etracker-budget-2026-11.csv" })));
    await waitFor(() => expect(mocks.writeFile).toHaveBeenCalled());
    expect(String(mocks.writeFile.mock.calls[0][0])).toMatch(/budget\.csv$/);
    expect(new TextDecoder().decode(mocks.writeFile.mock.calls[0][1])).toContain('"Food","expense","Food","25000"');
    expect(await screen.findByRole("status")).toHaveTextContent("Budget plan CSV saved.");
  });

  it("creates an independent monthly budget from a template", async () => {
    render(<BudgetingPage />);
    fireEvent.change(await screen.findByLabelText("Budget period"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Template"), { target: { value: "template" } });
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2026-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Create monthly budget" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("create_budget_period", { templateId: "template", month: "2026-12" }));
    expect(await screen.findByRole("status")).toHaveTextContent("independent plan");
    expect(document.activeElement).toBe(document.getElementById("budget-period-review"));
  });

  it("edits a monthly snapshot independently", async () => {
    render(<BudgetingPage />);
    expect(await screen.findByText("Food", { selector: "td" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Edit this monthly plan" }));
    fireEvent.change(screen.getByLabelText("Plan amount 1"), { target: { value: "300.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save monthly plan" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("update_budget_period_items", { budgetId: "budget", items: [{ item_type: "expense", category_id: "food", label: "Food", amount_minor: 30000 }] }));
  });

  it("keeps at least one item while editing a monthly plan", async () => {
    render(<BudgetingPage />);
    expect(await screen.findByText("Food", { selector: "td" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit this monthly plan" }));
    fireEvent.click(within(document.getElementById("budget-period-review")!).getByRole("button", { name: "Add planned item" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove plan item 2" }));

    expect(screen.queryByLabelText("Plan label 2")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove plan item 1" })).toBeDisabled();
  });

  it("edits a template without changing existing month snapshots", async () => {
    render(<BudgetingPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit selected template" }));
    fireEvent.change(await screen.findByLabelText("Template name"), { target: { value: "Updated household" } });
    fireEvent.click(screen.getByRole("button", { name: "Save template changes" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("update_budget_template", { templateId: "template", name: "Updated household", items: [{ item_type: "expense", category_id: "food", label: "Food", amount_minor: 25000 }] }));
  });

  it("loads CSV budget rows into the template editor for review before saving", async () => {
    render(<BudgetingPage />);
    fireEvent.click(await screen.findByText("Import a budget plan"));
    const file = new File(["Category,Planned Amount,Type\nFood,250.00,expense"], "November plan.csv", { type: "text/csv" });
    fireEvent.change(await screen.findByLabelText("Budget plan file"), { target: { files: [file] } });
    expect(await screen.findByRole("status")).toHaveTextContent("1 plan items loaded for review");
    expect(screen.getByLabelText("Template name")).toHaveValue("November plan");
    expect(screen.getByLabelText("Item label 1")).toHaveValue("Food");
    fireEvent.change(screen.getByLabelText("Category 1"), { target: { value: "food" } });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("create_budget_template", { request: { name: "November plan", currency_code: "KES", items: [{ item_type: "expense", category_id: "food", label: "Food", amount_minor: 25000 }] } }));
  });

  it("explains how to add a category when none are available to select", async () => {
    const navigate = vi.fn();
    mocks.categories.mockResolvedValue([]);
    render(<BudgetingPage navigate={navigate} initialMonth="2026-11" />);
    expect(await screen.findByLabelText("Month")).toHaveValue("2026-11");
    fireEvent.click(await screen.findByRole("button", { name: "Open Categories" }));
    expect(navigate).toHaveBeenCalledWith("Categories");
  });
});
