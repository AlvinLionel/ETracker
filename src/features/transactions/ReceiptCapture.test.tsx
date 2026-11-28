import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ReceiptCapture from "./ReceiptCapture";

const mocks = vi.hoisted(() => ({ createWorker: vi.fn(), recognize: vi.fn(), terminate: vi.fn(), onApply: vi.fn() }));
vi.mock("tesseract.js", () => ({ createWorker: mocks.createWorker }));

describe("ReceiptCapture", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createWorker.mockResolvedValue({ recognize: mocks.recognize, terminate: mocks.terminate });
    mocks.recognize.mockResolvedValue({ data: { text: "FRESH MART\nReceipt\nDate: 19/11/2026\nTOTAL KES 525.50" } });
    mocks.terminate.mockResolvedValue(undefined);
  });

  it("reads locally, lets the user review suggestions and does not submit a transaction", async () => {
    render(<ReceiptCapture onApply={mocks.onApply} />);
    fireEvent.change(screen.getByLabelText("Receipt image"), { target: { files: [new File(["image"], "receipt.jpg", { type: "image/jpeg" })] } });

    expect(await screen.findByText("FRESH MART")).toBeInTheDocument();
    expect(screen.getByText("525.50")).toBeInTheDocument();
    expect(mocks.createWorker).toHaveBeenCalledWith("eng", 1, expect.objectContaining({ workerBlobURL: false, gzip: true }));
    expect(mocks.terminate).toHaveBeenCalledOnce();
    expect(mocks.onApply).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Use suggestions in form" }));
    expect(mocks.onApply).toHaveBeenCalledWith({ merchant: "FRESH MART", amount: "525.50", date: "2026-11-19" });
  });

  it("rejects unsupported files before starting OCR", async () => {
    render(<ReceiptCapture onApply={mocks.onApply} />);
    fireEvent.change(screen.getByLabelText("Receipt image"), { target: { files: [new File(["pdf"], "receipt.pdf", { type: "application/pdf" })] } });
    expect(await screen.findByText("Choose a JPEG or PNG receipt image.")).toBeInTheDocument();
    expect(mocks.createWorker).not.toHaveBeenCalled();
  });

  it("returns to a usable manual-entry state when OCR finds no receipt fields", async () => {
    mocks.recognize.mockResolvedValue({ data: { text: "Meeting agenda\n1. Welcome\n2. Discussion" } });
    render(<ReceiptCapture onApply={mocks.onApply} />);
    fireEvent.change(screen.getByLabelText("Receipt image"), { target: { files: [new File(["image"], "photo.png", { type: "image/png" })] } });
    await waitFor(() => expect(screen.getByText("This image did not look like a receipt. You can still enter the transaction manually.")).toBeInTheDocument());
    expect(mocks.onApply).not.toHaveBeenCalled();
  });
});
