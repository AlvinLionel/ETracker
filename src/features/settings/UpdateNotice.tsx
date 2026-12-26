import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { exit } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Download, X } from "lucide-react";
import { SUPPORT_URL } from "../../shared/support";

const MAX_UPDATE_RETRIES = 3;
const UPDATE_RETRY_DELAY_MS = 1_000;

export default function UpdateNotice() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installAttempt, setInstallAttempt] = useState(0);
  const [installed, setInstalled] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [supportError, setSupportError] = useState(false);
  const updateRef = useRef<Update | null>(null);

  useEffect(() => {
    if (!isTauri()) return;

    let disposed = false;
    void check({ timeout: 10_000 })
      .then(async (candidate) => {
        if (disposed) {
          await Promise.resolve(candidate?.close()).catch(() => {});
          return;
        }
        updateRef.current = candidate;
        setUpdate(candidate);
      })
      .catch(() => {
        // Update checks are best effort. Offline use and failed checks stay quiet.
      });

    return () => {
      disposed = true;
      void Promise.resolve(updateRef.current?.close()).catch(() => {});
    };
  }, []);

  if (!update) return null;

  if (installed) {
    return (
      <section aria-label="Application update" className="mx-3 mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 sm:mx-5 lg:mx-6">
        <Download size={17} aria-hidden="true" className="shrink-0" />
        <p className="min-w-0 flex-1"><span className="font-semibold">ETracker {update.version} is installed.</span> Close and reopen ETracker to use the updated version.</p>
        <button type="button" onClick={() => void exit(0)} className="rounded-sm bg-emerald-800 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-900">Close ETracker</button>
      </section>
    );
  }

  const dismiss = () => {
    setUpdate(null);
    const current = updateRef.current;
    updateRef.current = null;
    void Promise.resolve(current?.close()).catch(() => {});
  };

  const install = async () => {
    setInstalling(true);
    setInstallAttempt(0);
    setInstallError(null);
    try {
      let lastError: unknown;
      for (let attempt = 0; attempt <= MAX_UPDATE_RETRIES; attempt += 1) {
        setInstallAttempt(attempt + 1);
        try {
          await update.downloadAndInstall();
          setInstalled(true);
          return;
        } catch (error) {
          lastError = error;
          if (attempt === MAX_UPDATE_RETRIES) break;
          console.warn(`Update attempt ${attempt + 1} failed; retrying.`, error);
          await new Promise((resolve) => setTimeout(resolve, UPDATE_RETRY_DELAY_MS * 2 ** attempt));
        }
      }

      console.error("Failed to download and install update after retries:", lastError);
      const details = lastError instanceof Error ? lastError.message : String(lastError);
      setInstallError(details || "No error details were provided.");
    } finally {
      setInstalling(false);
    }
  };

  const reportIssue = async () => {
    setSupportError(false);
    try {
      await openUrl(SUPPORT_URL);
    } catch (error) {
      console.error("Failed to open the support page:", error);
      setSupportError(true);
    }
  };

  return (
    <section aria-label="Application update" className="mx-3 mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 sm:mx-5 lg:mx-6">
      <Download size={17} aria-hidden="true" className="shrink-0" />
      <p className="min-w-0 flex-1">
        <span className="font-semibold">ETracker {update.version} is ready.</span>{" "}
        {installing ? `Downloading and installing (attempt ${installAttempt} of ${MAX_UPDATE_RETRIES + 1})…` : installError ? "The update could not be installed. Retry or install the latest version manually." : "Install it now or keep using this version."}
      </p>
      {installError && (
        <details className="basis-full min-w-0 text-xs">
          <summary className="cursor-pointer font-medium">Technical details</summary>
          <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap wrap-break-word">{installError}</pre>
        </details>
      )}
      {installError && <button type="button" onClick={() => void reportIssue()} className="rounded-sm border border-emerald-800 px-3 py-2 text-xs font-semibold hover:bg-emerald-100">Report this issue</button>}
      {supportError && <p role="alert" className="basis-full text-xs">Could not open the support page. Visit {SUPPORT_URL}</p>}
      {!installing && <button type="button" onClick={() => void install()} className="rounded-sm bg-emerald-800 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-900">Install update</button>}
      {!installing && <button type="button" onClick={dismiss} aria-label="Remind me later" title="Remind me later" className="rounded-sm p-2 text-emerald-800 hover:bg-emerald-100"><X size={16} aria-hidden="true" /></button>}
      {installing && <span role="status" className="text-xs font-medium">Please keep ETracker open until installation starts.</span>}
    </section>
  );
}
