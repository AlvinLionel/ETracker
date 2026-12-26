import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SyncPage from "./SyncPage";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  scan: vi.fn(),
  toDataURL: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-barcode-scanner", () => ({
  Format: { QRCode: "qr-code" },
  scan: mocks.scan,
}));
vi.mock("qrcode", () => ({ default: { toDataURL: mocks.toDataURL } }));

const inventory = {
  protocol_version: 1,
  accounts: 1,
  categories: 2,
  transactions: 3,
  budget_templates: 0,
  budget_periods: 0,
  savings_goals: 0,
  subscriptions: 0,
  completed_imports: 0,
};
const invite = JSON.stringify({ session_id: "temporary-session" });
const hostStatus = { running: false, expired: false, invite_json: null };

describe("SyncPage", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.scan.mockReset();
    mocks.toDataURL.mockReset().mockResolvedValue("data:image/png;base64,qr-code");
  });

  it.each(["windows", "linux"])("shows only the PC session on %s", async (operatingSystem) => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "get_sync_platform") return Promise.resolve(operatingSystem);
      if (command === "get_sync_inventory") return Promise.resolve(inventory);
      if (command === "get_sync_host_status") return Promise.resolve(hostStatus);
      if (command === "start_sync_host") return Promise.resolve(invite);
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    render(<SyncPage />);
    expect(await screen.findByRole("heading", { name: "PC session" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Join your PC" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Start PC session" }));
    expect(await screen.findByAltText("Temporary ETracker sync invitation QR code")).toHaveAttribute("src", "data:image/png;base64,qr-code");
    expect(mocks.toDataURL).toHaveBeenCalledWith(invite, { errorCorrectionLevel: "M", margin: 2, width: 320 });
  });

  it("scans the PC invitation QR code and joins without manual session ID entry", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "get_sync_platform") return Promise.resolve("android");
      if (command === "get_sync_inventory") return Promise.resolve(inventory);
      if (command === "get_sync_host_status") return Promise.resolve(hostStatus);
      if (command === "join_sync_session") return Promise.resolve({ local_inventory: inventory, peer_inventory: inventory });
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });
    mocks.scan.mockResolvedValue({ content: invite });

    render(<SyncPage />);
    expect(await screen.findByRole("heading", { name: "Join your PC" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "PC session" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Scan PC QR code" }));
    expect(await screen.findByText("Connected securely. This was a read-only inventory preview; no financial records changed.")).toBeInTheDocument();
    expect(mocks.scan).toHaveBeenCalledWith({ formats: ["qr-code"] });
    expect(mocks.invoke).toHaveBeenCalledWith("join_sync_session", { inviteJson: invite });
    expect(screen.getByRole("region", { name: "PC inventory" })).toBeInTheDocument();
  });

  it("does not show a mismatched session action on unsupported platforms", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "get_sync_platform") return Promise.resolve("macos");
      if (command === "get_sync_inventory") return Promise.resolve(inventory);
      if (command === "get_sync_host_status") return Promise.resolve(hostStatus);
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    render(<SyncPage />);
    expect(await screen.findByText("Device sync is available on Windows, Linux, and Android.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "PC session" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Join your PC" })).not.toBeInTheDocument();
  });
});
