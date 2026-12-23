import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import App from "./App";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((command: string) => Promise.resolve(
    command === "get_user_preferences"
      ? {
        subscription_reminders_enabled: true,
        subscription_reminder_days: 7,
        android_subscription_notifications_enabled: false,
        theme: "system",
        grid_opacity: 5,
        row_density: "standard",
        supported_currencies: ["KES"],
      }
      : command === "search_transactions"
        ? { items: [], total: 0 }
        : [],
  )),
  isTauri: () => false,
}));

vi.mock("./features/dashboard/DashboardPage", () => ({
  default: () => <div>Dashboard test content</div>,
}));

vi.mock("./features/imports/ImportsPage", async () => {
  const { useState } = await import("react");
  return {
    default: ({ navigate }: { navigate: (page: string) => void }) => {
      const [progress, setProgress] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setProgress(true)}>Set import progress</button>
          {progress && <p>Import progress retained</p>}
          <button type="button" onClick={() => navigate("Transactions")}>Leave imports</button>
        </div>
      );
    },
  };
});

describe("application navigation shell", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
  });

  it("provides compact navigation and keeps the active page in sync", async () => {
    render(<App />);

    expect(await screen.findByText("Dashboard test content")).toBeInTheDocument();
    const now = new Date();
    expect(screen.getByText(`Calendar Q${Math.floor(now.getMonth() / 3) + 1} · ${now.getFullYear()}`)).toBeInTheDocument();
    const planningMonth = screen.getByLabelText("Planning month");
    fireEvent.change(planningMonth, { target: { value: "2026-11" } });
    expect(planningMonth).toHaveValue("2026-11");
    expect(screen.getByRole("button", { name: "Reconcile statement" })).toHaveAttribute("title", "Open statement import reconciliation");
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBeInTheDocument();
    const compactNavigation = screen.getByRole("navigation", { name: "Compact navigation" });
    fireEvent.click(screen.getByRole("button", { name: "Collapse navigation" }));
    fireEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
    expect(screen.getByRole("button", { name: "Collapse navigation" })).toBeInTheDocument();
    const compactLabels = within(compactNavigation).getAllByRole("button").map((button) => button.textContent);
    expect(compactLabels.indexOf("Imports")).toBeLessThan(compactLabels.indexOf("Transactions"));
    expect(compactLabels.indexOf("Categories")).toBeLessThan(compactLabels.indexOf("Transactions"));
    expect(compactLabels.indexOf("Analytics")).toBeLessThan(compactLabels.indexOf("Budgeting"));
    expect(compactLabels.indexOf("Forecasting")).toBeLessThan(compactLabels.indexOf("Budgeting"));
    fireEvent.click(within(compactNavigation).getByRole("button", { name: "Categories" }));
    expect(await screen.findByRole("heading", { name: "Categories", level: 1 })).toBeInTheDocument();
    fireEvent.click(within(compactNavigation).getByRole("button", { name: "Accounts" }));

    expect(await screen.findByRole("heading", { name: "Accounts & Balance Portfolio", level: 1 })).toBeInTheDocument();
    expect(within(compactNavigation).getByRole("button", { name: "Accounts" })).toHaveAttribute("aria-current", "page");
  });

  it("opens transaction entry from the app header action", async () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "+ Add transaction" }));

    expect(await screen.findByRole("heading", { name: "Transaction Journal & Audit Ledger" })).toBeInTheDocument();
    expect(await screen.findByLabelText("Type")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toHaveAttribute("aria-expanded", "true");
  });

  it("retains import workspace state when navigating away and back", async () => {
    render(<App />);
    const compactNavigation = screen.getByRole("navigation", { name: "Compact navigation" });
    fireEvent.click(within(compactNavigation).getByRole("button", { name: "Imports" }));
    fireEvent.click(screen.getByRole("button", { name: "Set import progress" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave imports" }));
    fireEvent.click(within(compactNavigation).getByRole("button", { name: "Imports" }));

    expect(await screen.findByText("Import progress retained")).toBeInTheDocument();
  });

  it("reports when saved appearance preferences cannot be loaded", async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error("Preference load failed"));
    render(<App />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Saved appearance preferences could not be loaded. Default appearance is being used.");
  });
});
