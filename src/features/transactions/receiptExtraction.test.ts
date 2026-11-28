import { describe, expect, it } from "vitest";
import { extractReceiptSuggestions } from "./receiptExtraction";

describe("receipt suggestion extraction", () => {
  it("extracts a merchant, clearly labelled total and unambiguous day-first date", () => {
    expect(extractReceiptSuggestions("FRESH MART\nTAX INVOICE\nDate: 19/11/2026\nSubtotal KES 450.00\nTOTAL KES 525.50\nThank you")).toEqual({
      merchant: "FRESH MART",
      amount: "525.50",
      date: "2026-11-19",
    });
  });

  it("does not guess an ambiguous date or a total without receipt cues", () => {
    expect(extractReceiptSuggestions("Grocery Shop\nReceipt\nDate 04/05/2026\nTotal KES 82.00")).toEqual({
      merchant: "Grocery Shop",
      amount: "82.00",
      date: null,
    });
    expect(extractReceiptSuggestions("Planning notes\nTotal 82.00")).toBeNull();
  });

  it("rejects invalid dates and non-positive totals", () => {
    expect(extractReceiptSuggestions("Market\nReceipt\nDate 31/02/2026\nTotal 0.00")).toEqual({
      merchant: "Market",
      amount: null,
      date: null,
    });
  });
});
