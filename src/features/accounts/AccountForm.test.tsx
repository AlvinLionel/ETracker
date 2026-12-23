
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import AccountForm from "./AccountForm"
import type { CreateAccountInput } from "./types";

describe("AccountForm", () => {
  it("creates an account without an opening balance", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    render(
      <AccountForm
        isSubmitting={false}
        supportedCurrencies={["KES", "USD"]}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Account name/), {
      target: { value: "Personal M-Pesa" },
    });

    fireEvent.change(screen.getByLabelText(/Institution/), {
      target: { value: "Safaricom" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(onSubmit).toHaveBeenCalledWith({
      name: "Personal M-Pesa",
      account_type: "mobile_money",
      currency_code: "KES",
      account_type_detail: null,
      institution_name: "Safaricom",
      notes: null,
      opening_balance: null,
    } satisfies CreateAccountInput);
  });

  it("defaults the opening balance date to the current local date and time", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T13:45:00.000Z"));
    render(
      <AccountForm
        isSubmitting={false}
        supportedCurrencies={["KES", "USD"]}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Account name/), {
      target: { value: "Equity Personal" },
    });
    fireEvent.change(screen.getByLabelText(/Amount \(KES\)/), {
      target: { value: "1250.50" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      opening_balance: {
        amount_minor: 125050,
        occurred_at: new Date("2026-12-22T13:45:00.000Z").toISOString(),
      },
    }));
    vi.useRealTimers();
  });

  it("converts the opening balance to minor units and normalizes its date", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    render(
      <AccountForm
        isSubmitting={false}
        supportedCurrencies={["KES", "USD"]}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Account name/), {
      target: { value: "Equity Personal" },
    });
    fireEvent.change(screen.getByLabelText(/Account type/), {
      target: { value: "bank" },
    });
    fireEvent.change(screen.getByLabelText(/Institution/), {
      target: { value: "Equity Bank" },
    });
    fireEvent.change(screen.getByLabelText(/Amount \(KES\)/), {
      target: { value: "1250.50" },
    });
    fireEvent.change(
      screen.getByLabelText(/Opening date and time/),
      {
        target: { value: "2026-11-05T10:30" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(onSubmit).toHaveBeenCalledWith({
      name: "Equity Personal",
      account_type: "bank",
      currency_code: "KES",
      account_type_detail: null,
      institution_name: "Equity Bank",
      notes: null,
      opening_balance: {
        amount_minor: 125050,
        occurred_at: new Date("2026-11-05T10:30").toISOString(),
      },
    } satisfies CreateAccountInput);
  });

  it("keeps the form open on backdrop interaction and requires a custom type for Other", async () => {
    const onCancel = vi.fn();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<AccountForm supportedCurrencies={["KES", "USD"]} isSubmitting={false} onSubmit={onSubmit} onCancel={onCancel} />);

    fireEvent.mouseDown(screen.getByRole("dialog").parentElement!);
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Account type"), { target: { value: "other" } });
    expect(screen.queryByRole("option", { name: "Cash" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Account name/), { target: { value: "Brokerage" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByLabelText(/Specify account type/)).toBeRequired();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Specify account type/), { target: { value: "Investment account" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      account_type: "other",
      account_type_detail: "Investment account",
    }));
  });

  it("sends the selected account currency and labels opening balance accordingly", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<AccountForm supportedCurrencies={["KES", "USD"]} isSubmitting={false} onSubmit={onSubmit} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Account name/), { target: { value: "US wallet" } });
    fireEvent.change(screen.getByLabelText("Account currency"), { target: { value: "USD" } });
    expect(screen.getByText("Amount (USD)")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "12.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ currency_code: "USD", opening_balance: expect.objectContaining({ amount_minor: 1250 }) }));
  });
});
