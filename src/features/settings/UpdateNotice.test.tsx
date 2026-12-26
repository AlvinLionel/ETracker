import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UpdateNotice from "./UpdateNotice";

const mocks = vi.hoisted(() => ({ check: vi.fn(), isTauri: vi.fn(), exit: vi.fn(), openUrl: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: mocks.isTauri }));
vi.mock("@tauri-apps/api/app", () => ({ exit: mocks.exit }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: mocks.check }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mocks.openUrl }));

describe("UpdateNotice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isTauri.mockReturnValue(true);
    mocks.check.mockResolvedValue(null);
    mocks.openUrl.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("quietly skips update checks in the browser and when no update exists", async () => {
    mocks.isTauri.mockReturnValue(false);
    const { unmount } = render(<UpdateNotice />);
    expect(mocks.check).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Application update")).not.toBeInTheDocument();

    unmount();
    mocks.isTauri.mockReturnValue(true);
    render(<UpdateNotice />);
    await waitFor(() => expect(mocks.check).toHaveBeenCalledWith({ timeout: 10_000 }));
    expect(screen.queryByLabelText("Application update")).not.toBeInTheDocument();
  });

  it("offers an explicit install action and lets the user defer", async () => {
    const update = { version: "0.2.0", downloadAndInstall: vi.fn(), close: vi.fn().mockResolvedValue(undefined) };
    mocks.check.mockResolvedValue(update);
    render(<UpdateNotice />);

    expect(await screen.findByText("ETracker 0.2.0 is ready.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remind me later" }));
    expect(update.close).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText("Application update")).not.toBeInTheDocument();
  });

  it("retries a transient install failure and succeeds without displaying an error", async () => {
    const update = {
      version: "0.2.0",
      downloadAndInstall: vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValue(undefined),
      close: vi.fn(),
    };
    mocks.check.mockResolvedValue(update);
    render(<UpdateNotice />);

    expect(await screen.findByText("ETracker 0.2.0 is ready.")).toBeInTheDocument();
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Install update" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });

    expect(update.downloadAndInstall).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Close and reopen ETracker to use the updated version.")).toBeInTheDocument();
  });

  it("shows the updater error details after three retries and keeps manual retry available", async () => {
    const update = { version: "0.2.0", downloadAndInstall: vi.fn().mockRejectedValue(new Error("network")), close: vi.fn() };
    mocks.check.mockResolvedValue(update);
    render(<UpdateNotice />);

    expect(await screen.findByText("ETracker 0.2.0 is ready.")).toBeInTheDocument();
    const installButton = screen.getByRole("button", { name: "Install update" });
    vi.useFakeTimers();
    fireEvent.click(installButton);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.advanceTimersByTimeAsync(2_000);
      await vi.advanceTimersByTimeAsync(4_000);
    });

    expect(update.downloadAndInstall).toHaveBeenCalledTimes(4);
    expect(screen.getByText("The update could not be installed. Retry or install the latest version manually.")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Technical details"));
    expect(screen.getByText("network")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Report this issue" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.openUrl).toHaveBeenCalledWith("https://alvinlionel.github.io/ETracker/#contact");
    fireEvent.click(screen.getByRole("button", { name: "Install update" }));
    expect(update.downloadAndInstall).toHaveBeenCalledTimes(5);
  });

  it("asks the user to close and reopen after a successful desktop update", async () => {
    const update = { version: "0.2.0", downloadAndInstall: vi.fn().mockResolvedValue(undefined), close: vi.fn() };
    mocks.check.mockResolvedValue(update);
    render(<UpdateNotice />);

    fireEvent.click(await screen.findByRole("button", { name: "Install update" }));
    expect(await screen.findByText("Close and reopen ETracker to use the updated version.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close ETracker" }));
    expect(mocks.exit).toHaveBeenCalledWith(0);
  });
});
