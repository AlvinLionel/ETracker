import { useState } from "react";
import { extractReceiptSuggestions, type ReceiptSuggestions } from "./receiptExtraction";

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
type ReceiptOcrWorker = Awaited<ReturnType<typeof import("tesseract.js").createWorker>>;

interface ReceiptCaptureProps {
  disabled?: boolean;
  onApply: (suggestions: ReceiptSuggestions) => void;
}

function ocrAsset(path: string): string {
  return new URL(`/ocr/${path}`, window.location.href).toString();
}

async function makeHighContrastReceipt(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file);
  const targetWidth = Math.min(2400, Math.max(bitmap.width, 1600));
  const scale = targetWidth / bitmap.width;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    bitmap.close();
    throw new Error("Receipt image could not be prepared.");
  }

  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let index = 0; index < image.data.length; index += 4) {
    const gray = image.data[index] * 0.299 + image.data[index + 1] * 0.587 + image.data[index + 2] * 0.114;
    const contrast = Math.max(0, Math.min(255, (gray - 128) * 1.45 + 128));
    image.data[index] = contrast;
    image.data[index + 1] = contrast;
    image.data[index + 2] = contrast;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

function suggestionScore(suggestions: ReceiptSuggestions | null, confidence: number): number {
  if (!suggestions) return 0;
  return Number(Boolean(suggestions.merchant)) * 20 + Number(Boolean(suggestions.amount)) * 50 + Number(Boolean(suggestions.date)) * 20 + Math.max(0, confidence) / 100;
}

export default function ReceiptCapture({ disabled = false, onApply }: ReceiptCaptureProps) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState("");
  const [suggestions, setSuggestions] = useState<ReceiptSuggestions | null>(null);
  const [fileName, setFileName] = useState("");

  async function scan(file?: File) {
    setMessage("");
    setSuggestions(null);
    setFileName(file?.name ?? "");
    if (!file) return;
    if (!(file.type === "image/jpeg" || file.type === "image/png")) {
      setMessage("Choose a JPEG or PNG receipt image.");
      return;
    }
    if (file.size === 0 || file.size > MAX_RECEIPT_BYTES) {
      setMessage("Receipt images must be between 1 byte and 10 MiB.");
      return;
    }

    setBusy(true);
    setProgress(0);
    let worker: ReceiptOcrWorker | undefined;
    try {
      const { createWorker, PSM } = await import("tesseract.js");
      worker = await createWorker("eng", 1, {
        workerPath: ocrAsset("worker.min.js"),
        workerBlobURL: false,
        corePath: ocrAsset("core"),
        langPath: ocrAsset("lang"),
        gzip: true,
        logger: (event) => {
          if (event.status === "recognizing text" && event.progress !== undefined) setProgress(event.progress);
        },
      });
      const result = await worker.recognize(file);
      let extracted = extractReceiptSuggestions(result.data.text);
      let confidence = result.data.confidence;
      if (confidence < 92 || !extracted?.merchant || !extracted.amount || !extracted.date) {
        setMessage("Improving receipt readability locally…");
        setProgress(0);
        const enhanced = await makeHighContrastReceipt(file);
        const retry = await worker.recognize(enhanced);
        const retrySuggestions = extractReceiptSuggestions(retry.data.text);
        if (suggestionScore(retrySuggestions, retry.data.confidence) > suggestionScore(extracted, confidence)) {
          extracted = retrySuggestions;
          confidence = retry.data.confidence;
        }
        if (!extracted?.amount || !extracted.merchant || !extracted.date) {
          setMessage("Checking the receipt as a single-column layout…");
          setProgress(0);
          await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_COLUMN, preserve_interword_spaces: "1" });
          const columnRetry = await worker.recognize(enhanced);
          const columnSuggestions = extractReceiptSuggestions(columnRetry.data.text);
          if (suggestionScore(columnSuggestions, columnRetry.data.confidence) > suggestionScore(extracted, confidence)) {
            extracted = columnSuggestions;
            confidence = columnRetry.data.confidence;
          }
        }
        setMessage("");
      }
      if (!extracted) {
        setMessage("This image did not look like a receipt. You can still enter the transaction manually.");
        return;
      }
      setSuggestions(extracted);
      if (!extracted.merchant && !extracted.amount && !extracted.date) {
        setMessage("A receipt was detected, but no reliable fields were found. Enter the details manually.");
      }
    } catch {
      setMessage("Local receipt reading failed. You can enter the transaction manually.");
    } finally {
      await worker?.terminate().catch(() => {});
      setBusy(false);
    }
  }

  return (
    <section className="md:col-span-3 rounded-md border border-[var(--workspace-line)] bg-[var(--workspace-subtle-surface)] p-4" aria-label="Receipt assistance">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Read a receipt</h3>
          <p className="workspace-muted mt-1 text-xs">JPEG or PNG, up to 10 MiB. Processing stays on this device; review every suggestion before saving.</p>
        </div>
        <label className="rounded-sm border border-[var(--workspace-line)] bg-[var(--workspace-surface)] px-3 py-2 text-xs font-semibold hover:bg-[var(--workspace-accent-soft)]">
          {busy ? "Reading receipt…" : "Choose receipt image"}
          <input aria-label="Receipt image" type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" disabled={disabled || busy} onChange={(event) => void scan(event.target.files?.[0])} className="sr-only" />
        </label>
      </div>
      {fileName && <p className="workspace-muted mt-2 text-xs">Selected: {fileName}</p>}
      {busy && <div className="mt-3" role="status"><div className="h-1.5 overflow-hidden rounded bg-[var(--workspace-line)]"><div className="h-full bg-[var(--workspace-accent)] transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} /></div><p className="workspace-muted mt-1 text-xs">Reading locally… {Math.round(progress * 100)}%</p></div>}
      {message && <p className="mt-3 text-sm text-[var(--workspace-warning)]" role="status">{message}</p>}
      {suggestions && <div className="mt-3 rounded border border-[var(--workspace-line)] bg-[var(--workspace-surface)] p-3">
        <p className="text-xs font-semibold">Review extracted suggestions</p>
        <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-3">
          <div><dt className="workspace-muted">Merchant</dt><dd className="mt-0.5 break-words">{suggestions.merchant ?? "Not found"}</dd></div>
          <div><dt className="workspace-muted">Total</dt><dd className="mt-0.5">{suggestions.amount ?? "Not found"}</dd></div>
          <div><dt className="workspace-muted">Date</dt><dd className="mt-0.5">{suggestions.date ?? "Not found"}</dd></div>
        </dl>
        <button type="button" disabled={disabled || (!suggestions.merchant && !suggestions.amount && !suggestions.date)} onClick={() => onApply(suggestions)} className="mt-3 rounded-sm bg-[var(--workspace-accent)] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Use suggestions in form</button>
      </div>}
      <p className="workspace-muted mt-2 text-xs">After saving, attach the original image from the transaction’s Documents action if you want to retain it as evidence.</p>
    </section>
  );
}
