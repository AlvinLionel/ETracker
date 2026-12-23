export interface ReceiptSuggestions {
  merchant: string | null;
  amount: string | null;
  date: string | null;
}

const RECEIPT_TERMS = /\b(rece[i1l]pt|invo[i1l]ce|subt[o0]tal|cash[i1l]er|t[i1l]ll|mpesa|m-pesa|thank y[o0]u|payment received|tax invoice)\b/i;
const LABELLED_TOTAL = /\b(?:grand\s+t[o0]tal|t[o0]tal\s+paid|amount\s+paid|t[o0]tal|amount\s+due)\b[^\d]{0,20}(?:kes|kshs?)?\s*([\dOoIl|,]+(?:\.[\dOoIl|]{1,2})?)/gi;
const ISO_DATE = /\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/;
const DAY_FIRST_DATE = /\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/;

function normalizeAmount(value: string): string | null {
  const numeric = Number(value.replace(/[Oo]/g, "0").replace(/[Il|]/g, "1").replace(/,/g, ""));
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 999_999_999_999) return null;
  return numeric.toFixed(2);
}

function extractDate(text: string): string | null {
  const iso = ISO_DATE.exec(text);
  if (iso) {
    const [, year, month, day] = iso;
    const candidate = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    return isRealDate(candidate) ? candidate : null;
  }

  const dayFirst = DAY_FIRST_DATE.exec(text);
  if (!dayFirst) return null;
  const [, dayText, monthText, year] = dayFirst;
  const day = Number(dayText);
  const month = Number(monthText);
  // Ambiguous dates such as 04/05/2026 need the user to enter the date themselves.
  if (day <= 12 && month <= 12) return null;
  const candidate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isRealDate(candidate) ? candidate : null;
}

function isRealDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function extractReceiptSuggestions(text: string): ReceiptSuggestions | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0 || !RECEIPT_TERMS.test(text)) return null;

  const merchant = lines.find((line) =>
    line.length >= 2 && line.length <= 80 && !/^\d+[\s./-]/.test(line) && !RECEIPT_TERMS.test(line) && !/\b(?:date|time|vat|pin|cashier|receipt|invoice|subtotal|total|amount|tax)\b/i.test(line),
  ) ?? null;

  const totals = [...text.matchAll(LABELLED_TOTAL)].map((match) => normalizeAmount(match[1])).filter((value): value is string => value !== null);
  const amount = totals.length ? totals[totals.length - 1] : null;

  return { merchant, amount, date: extractDate(text) };
}
