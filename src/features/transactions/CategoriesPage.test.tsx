import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CategoriesPage from "./CategoriesPage";

const invoke = vi.fn();
const confirmMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock("../../shared/confirmAction", () => ({ confirmAction: (...args: unknown[]) => confirmMock(...args) }));

describe("CategoriesPage", () => {
  beforeEach(() => {
    invoke.mockReset();
    confirmMock.mockReset().mockResolvedValue(true);
    let activeCategories = [{ id: "food", name: "Food", category_type: "expense", is_system: false }];
    invoke.mockImplementation((command: string, args?: { categoryType?: string; name?: string }) => {
      if (command === "list_import_category_rules") return Promise.resolve([]);
      if (command === "list_import_category_suggestions") return Promise.resolve([]);
      if (command === "list_active_categories") return Promise.resolve(activeCategories.filter((category) => category.category_type === args?.categoryType || (args?.categoryType === "expense" && category.category_type === "emergency")));
      if (command === "create_category") {
        const category = { id: "travel", name: args?.name ?? "Travel", category_type: args?.categoryType ?? "expense", is_system: false };
        activeCategories = [...activeCategories, category];
        return Promise.resolve(category);
      }
      if (command === "save_import_category_rule") return Promise.resolve({ rules: [], categorized_transaction_count: 2 });
      return Promise.resolve(undefined);
    });
  });

  it("creates a category that can be used to review spending", async () => {
    render(<CategoriesPage />);
    const activeCategories = await screen.findByText(/Active categories/);
    expect(activeCategories.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(activeCategories);
    expect(await screen.findByText("Food")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Category name"), { target: { value: "Travel" } });
    fireEvent.change(screen.getByLabelText("Identifying phrases"), { target: { value: "bus, taxi" } });
    fireEvent.click(screen.getByRole("button", { name: "Add category" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_category", { name: "Travel", categoryType: "expense" }));
    expect(invoke).toHaveBeenCalledWith("save_import_category_rule", { categoryId: "travel", categoryName: "Travel", categoryType: "expense", matchTexts: ["bus", "taxi"] });
    expect(await screen.findByRole("status")).toHaveTextContent("Categorized 2 matching existing uncategorized imported transactions across all accounts.");
    expect(await screen.findByText("Travel")).toBeInTheDocument();
    expect(document.activeElement).toBe(document.getElementById("active-category-section"));
  });

  it("creates an emergency category that is included with expense categories", async () => {
    render(<CategoriesPage />);
    fireEvent.change(screen.getByLabelText("Category name"), { target: { value: "Medical reserve" } });
    fireEvent.change(screen.getByLabelText("Identifying phrases"), { target: { value: "clinic, hospital" } });
    fireEvent.change(screen.getByLabelText("Category type"), { target: { value: "emergency" } });
    fireEvent.click(screen.getByRole("button", { name: "Add category" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_category", { name: "Medical reserve", categoryType: "emergency" }));
    expect(invoke).toHaveBeenCalledWith("save_import_category_rule", { categoryId: "travel", categoryName: "Medical reserve", categoryType: "expense", matchTexts: ["clinic", "hospital"] });
    expect(await screen.findByRole("status")).toHaveTextContent(/^Emergency category created\./);
    expect(await screen.findByText("Medical reserve")).toBeInTheDocument();
  });

  it("uses Other as a shortcut to name and classify a custom category", async () => {
    render(<CategoriesPage />);
    fireEvent.change(screen.getByLabelText("Category type"), { target: { value: "other" } });

    const nameInput = screen.getByLabelText("Category name");
    expect(nameInput).toHaveFocus();
    expect(screen.getByLabelText("Classify this category as")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Classify this category as"), { target: { value: "income" } });
    fireEvent.change(nameInput, { target: { value: "Consulting" } });
    fireEvent.change(screen.getByLabelText("Identifying phrases"), { target: { value: "consulting" } });
    fireEvent.click(screen.getByRole("button", { name: "Add category" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_category", { name: "Consulting", categoryType: "income" }));
  });

  it("edits the category rule name, type, and phrases together", async () => {
    invoke.mockImplementation((command: string, args?: { categoryType?: string; id?: string; categoryId?: string; categoryTypeRule?: string; categoryName?: string; matchTexts?: string[] }) => {
      if (command === "list_active_categories") return Promise.resolve([{ id: "food", name: "Food", category_type: "expense", is_system: false }].filter((category) => category.category_type === args?.categoryType));
      if (command === "list_import_category_rules") return Promise.resolve([{ category_id: "food", category_name: "Food", category_type: "expense", match_text: "market" }]);
      if (command === "list_import_category_suggestions") return Promise.resolve([]);
      if (command === "save_import_category_rule") return Promise.resolve({ rules: [], categorized_transaction_count: 0 });
      return Promise.resolve(undefined);
    });
    render(<CategoriesPage />);
    fireEvent.click(await screen.findByText(/Active categories/));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Display name for Food"), { target: { value: "Groceries" } });
    fireEvent.change(screen.getByLabelText("Category type for Food"), { target: { value: "income" } });
    fireEvent.change(screen.getByLabelText("Identifying phrases for Food"), { target: { value: "refund, reimbursement" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("save_import_category_rule", { categoryId: "food", categoryName: "Groceries", categoryType: "income", matchTexts: ["refund", "reimbursement"] }));
  });

  it("shows and applies imported category suggestions from the Categories page", async () => {
    invoke.mockImplementation((command: string, args?: { categoryType?: string; matchText?: string }) => {
      if (command === "list_active_categories") return Promise.resolve(args?.categoryType === "expense" ? [{ id: "food", name: "Food", category_type: "expense", is_system: false }] : []);
      if (command === "list_import_category_rules") return Promise.resolve([]);
      if (command === "list_import_category_suggestions") return Promise.resolve([{ category_name: "Green Valley Hotel", category_type: "expense", match_text: "green valley hotel", occurrence_count: 3 }]);
      if (command === "list_import_category_suggestion_transactions") return Promise.resolve([{ id: "tx-1", occurred_at: "2026-11-01T10:00:00Z", account_name: "Main", description: "Payment at Green Valley Hotel", amount_minor: 1250, currency_code: "KES" }]);
      if (command === "apply_import_category_suggestion") return Promise.resolve({ category_name: "Green Valley Hotel", category_type: "expense", match_text: args?.matchText, occurrence_count: 3, updated_existing_category: false, categorized_transaction_count: 3 });
      return Promise.resolve(undefined);
    });
    render(<CategoriesPage />);
    const suggestedCategories = await screen.findByText(/Suggested categories/);
    expect(suggestedCategories.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(suggestedCategories);
    expect(await screen.findByText(/appears in 3 uncategorized imported transactions/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review transactions" }));
    const review = await screen.findByRole("region", { name: "Transactions for green valley hotel" });
    expect(review).toHaveTextContent("Payment at Green Valley Hotel");
    expect(review).toHaveTextContent("2026-11-01 · Main");
    expect(review).toHaveTextContent("KES 12.50");
    fireEvent.click(screen.getByRole("button", { name: "Create suggested category & categorize matches" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("apply_import_category_suggestion", { categoryType: "expense", matchText: "green valley hotel", categoryId: null }));
    expect(await screen.findByText(/No suggestions yet/)).toBeInTheDocument();
  });

  it("offers to update a matching existing category and add the suggested phrase", async () => {
    invoke.mockImplementation((command: string, args?: { categoryType?: string; matchText?: string }) => {
      if (command === "list_active_categories") return Promise.resolve(args?.categoryType === "expense" ? [{ id: "bundles", name: "Bundles", category_type: "expense", is_system: false }] : []);
      if (command === "list_import_category_rules") return Promise.resolve([]);
      if (command === "list_import_category_suggestions") return Promise.resolve([{ category_name: "Bundle", category_type: "expense", match_text: "bundle", occurrence_count: 4 }]);
      if (command === "apply_import_category_suggestion") return Promise.resolve({ category_name: "Bundles", category_type: "expense", match_text: args?.matchText, occurrence_count: 4, updated_existing_category: true, categorized_transaction_count: 4 });
      return Promise.resolve(undefined);
    });
    render(<CategoriesPage />);
    fireEvent.click(await screen.findByText(/Suggested categories/));
    expect(await screen.findByText(/It will be added as an identifying phrase to Bundles/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add phrase to existing category" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("apply_import_category_suggestion", { categoryType: "expense", matchText: "bundle", categoryId: "bundles" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Updated “Bundles” with “bundle”");
    expect(await screen.findByText(/No suggestions yet/)).toBeInTheDocument();
  });

  it("lets a suggested phrase be added to a different existing category", async () => {
    invoke.mockImplementation((command: string, args?: { categoryType?: string; matchText?: string; categoryId?: string }) => {
      if (command === "list_active_categories") return Promise.resolve(args?.categoryType === "expense" ? [
        { id: "food", name: "Food", category_type: "expense", is_system: false },
        { id: "travel", name: "Travel", category_type: "expense", is_system: false },
      ] : []);
      if (command === "list_import_category_rules") return Promise.resolve([]);
      if (command === "list_import_category_suggestions") return Promise.resolve([{ category_name: "Green Valley Hotel", category_type: "expense", match_text: "green valley hotel", occurrence_count: 3 }]);
      if (command === "apply_import_category_suggestion") return Promise.resolve({ category_name: "Travel", category_type: "expense", match_text: args?.matchText, updated_existing_category: true, categorized_transaction_count: 3 });
      return Promise.resolve(undefined);
    });
    render(<CategoriesPage />);
    fireEvent.click(await screen.findByText(/Suggested categories/));

    const categorySelect = await screen.findByLabelText("Existing category for green valley hotel");
    fireEvent.change(categorySelect, { target: { value: "travel" } });
    fireEvent.click(screen.getByRole("button", { name: "Add phrase to existing category" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("apply_import_category_suggestion", { categoryType: "expense", matchText: "green valley hotel", categoryId: "travel" }));
  });

  it("does not suggest an identifying phrase already assigned to a category", async () => {
    invoke.mockImplementation((command: string, args?: { categoryType?: string }) => {
      if (command === "list_active_categories") return Promise.resolve(args?.categoryType === "expense" ? [{ id: "friends", name: "Friends", category_type: "expense", is_system: false }] : []);
      if (command === "list_import_category_rules") return Promise.resolve([{ category_id: "friends", category_name: "Friends", category_type: "expense", match_text: "Ryan-Thuku" }]);
      if (command === "list_import_category_suggestions") return Promise.resolve([{ category_name: "Ryan Thuku", category_type: "expense", match_text: "ryan thuku", occurrence_count: 3 }]);
      return Promise.resolve(undefined);
    });
    render(<CategoriesPage />);
    fireEvent.click(await screen.findByText(/Active categories/));
    expect(await screen.findByText("Friends")).toBeInTheDocument();
    fireEvent.click(await screen.findByText(/Suggested categories/));
    expect(screen.queryByText(/appears in 3 uncategorized imported transactions/)).not.toBeInTheDocument();
  });

  it("offers archive when history prevents category deletion", async () => {
    let categories = [{ id: "food", name: "Food", category_type: "expense", is_system: false }];
    invoke.mockImplementation((command: string, args?: { categoryType?: string; id?: string }) => {
      if (command === "list_active_categories") return Promise.resolve(categories.filter((category) => category.category_type === args?.categoryType || (args?.categoryType === "expense" && category.category_type === "emergency")));
      if (command === "list_import_category_rules") return Promise.resolve([]);
      if (command === "list_import_category_suggestions") return Promise.resolve([]);
      if (command === "delete_category") return Promise.reject("This category is used by existing records or plans. Archive it to preserve that history.");
      if (command === "archive_category") { categories = []; return Promise.resolve(); }
      return Promise.resolve(undefined);
    });
    render(<CategoriesPage />);
    fireEvent.click(await screen.findByText(/Active categories/));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    fireEvent.click(await screen.findByRole("button", { name: "Archive instead" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("archive_category", { id: "food" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Existing history and plans are preserved.");
  });
});
