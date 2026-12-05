import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSubscriptionReminderPlan,
  requestAndroidSubscriptionNotificationPermission,
  syncAndroidSubscriptionNotifications,
} from "./androidSubscriptionNotifications";

const notifications = vi.hoisted(() => ({
  cancel: vi.fn(),
  isPermissionGranted: vi.fn(),
  pending: vi.fn(),
  requestPermission: vi.fn(),
  sendNotification: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-notification", () => ({
  ...notifications,
  Schedule: { at: (date: Date, repeating: boolean, allowWhileIdle: boolean) => ({ at: { date, repeating, allowWhileIdle } }) },
}));

describe("buildSubscriptionReminderPlan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("navigator", { userAgent: "Android" });
    notifications.pending.mockResolvedValue([]);
    notifications.cancel.mockResolvedValue(undefined);
    notifications.isPermissionGranted.mockResolvedValue(true);
    notifications.requestPermission.mockResolvedValue("granted");
  });

  afterEach(() => vi.unstubAllGlobals());

  it("schedules a private reminder the day before an upcoming payment", () => {
    const now = new Date(2026, 11, 5, 8);
    const result = buildSubscriptionReminderPlan(
      [{ id: "internet", next_due_date: "2026-12-08", status: "active" }],
      7,
      now,
    );

    expect(result).toHaveLength(1);
    expect(result[0].scheduledAt).toEqual(new Date(2026, 11, 7, 9));
  });

  it("uses the due date morning when the day-before reminder time has passed", () => {
    const now = new Date(2026, 11, 5, 10);
    const result = buildSubscriptionReminderPlan(
      [{ id: "internet", next_due_date: "2026-12-06", status: "active" }],
      7,
      now,
    );

    expect(result[0].scheduledAt).toEqual(new Date(2026, 11, 6, 9));
  });

  it("excludes inactive, overdue, and out-of-window subscriptions", () => {
    const result = buildSubscriptionReminderPlan(
      [
        { id: "paused", next_due_date: "2026-12-06", status: "paused" },
        { id: "past", next_due_date: "2026-12-04", status: "active" },
        { id: "later", next_due_date: "2026-12-14", status: "active" },
      ],
      7,
      new Date(2026, 11, 5, 8),
    );

    expect(result).toEqual([]);
  });

  it("rejects malformed dates and invalid reminder windows", () => {
    expect(() => buildSubscriptionReminderPlan(
      [{ id: "broken", next_due_date: "2026-02-30", status: "active" }],
      7,
      new Date(2026, 1, 1, 8),
    )).toThrow("invalid next due date");
    expect(() => buildSubscriptionReminderPlan([], 31, new Date())).toThrow("between 1 and 30 days");
  });

  it("replaces only ETracker payment reminders", async () => {
    notifications.pending.mockResolvedValue([
      { id: 21, title: "Subscription payment reminder" },
      { id: 22, title: "Other scheduled notification" },
    ]);
    const now = new Date();
    const due = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3);
    const dueDate = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;

    const result = await syncAndroidSubscriptionNotifications(
      { android_subscription_notifications_enabled: true, subscription_reminder_days: 7 },
      [{ id: "internet", next_due_date: dueDate, status: "active" }],
    );

    expect(result).toBe("scheduled");
    expect(notifications.cancel).toHaveBeenCalledWith([21]);
    expect(notifications.sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      title: "Subscription payment reminder",
      id: expect.any(Number),
    }));
    expect(notifications.requestPermission).not.toHaveBeenCalled();
  });

  it("surfaces scheduling failures to the settings flow", async () => {
    notifications.sendNotification.mockRejectedValueOnce(new Error("Scheduling failed"));
    const now = new Date();
    const due = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3);
    const dueDate = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;

    await expect(syncAndroidSubscriptionNotifications(
      { android_subscription_notifications_enabled: true, subscription_reminder_days: 7 },
      [{ id: "internet", next_due_date: dueDate, status: "active" }],
    )).rejects.toThrow("Scheduling failed");
  });

  it("requests notification permission only on Android", async () => {
    await expect(requestAndroidSubscriptionNotificationPermission()).resolves.toBe("granted");
    expect(notifications.requestPermission).toHaveBeenCalledOnce();
  });

  it("cancels managed alerts and does not schedule when Android permission is denied", async () => {
    notifications.pending.mockResolvedValue([{ id: 21, title: "Subscription payment reminder" }]);
    notifications.isPermissionGranted.mockResolvedValue(false);
    notifications.requestPermission.mockResolvedValue("denied");

    const result = await syncAndroidSubscriptionNotifications(
      { android_subscription_notifications_enabled: true, subscription_reminder_days: 7 },
      [],
    );

    expect(result).toBe("permission-denied");
    expect(notifications.cancel).toHaveBeenCalledWith([21]);
    expect(notifications.sendNotification).not.toHaveBeenCalled();
  });
});
