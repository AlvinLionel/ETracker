import {
  cancel,
  isPermissionGranted,
  pending,
  requestPermission,
  Schedule,
  sendNotification,
} from "@tauri-apps/plugin-notification";

export type SubscriptionReminderPreference = {
  subscription_reminder_days: number;
  android_subscription_notifications_enabled: boolean;
};

export type SubscriptionReminderRecord = {
  id: string;
  next_due_date: string;
  status: string;
};

export type ScheduledSubscriptionReminder = {
  id: number;
  scheduledAt: Date;
};

const notificationTitle = "Subscription payment reminder";
const notificationBody = "An upcoming subscription payment is due soon. Open ETracker to review.";

export function isAndroidNotificationPlatform() {
  return typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
}

export function requestAndroidSubscriptionNotificationPermission() {
  if (!isAndroidNotificationPlatform()) return Promise.resolve("not-android" as const);
  if (typeof window !== "undefined" && typeof window.Notification !== "undefined") {
    const currentPermission = window.Notification.permission;
    if (currentPermission === "granted" || currentPermission === "denied") {
      return Promise.resolve(currentPermission);
    }
  }
  return requestPermission();
}

function parseLocalDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error("A subscription has an invalid next due date.");
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) {
    throw new Error("A subscription has an invalid next due date.");
  }
  return date;
}

function notificationId(subscriptionId: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < subscriptionId.length; index += 1) {
    hash = Math.imul(hash ^ subscriptionId.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0) % 2_147_483_646 + 1;
}

export function buildSubscriptionReminderPlan(
  subscriptions: SubscriptionReminderRecord[],
  reminderDays: number,
  now: Date,
): ScheduledSubscriptionReminder[] {
  if (!Number.isInteger(reminderDays) || reminderDays < 1 || reminderDays > 30) {
    throw new Error("The subscription reminder window must be between 1 and 30 days.");
  }

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const lastReminderDay = new Date(today);
  lastReminderDay.setDate(lastReminderDay.getDate() + reminderDays);
  const usedIds = new Set<number>();
  const plan: ScheduledSubscriptionReminder[] = [];

  for (const subscription of subscriptions) {
    if (subscription.status !== "active") continue;
    const dueDate = parseLocalDate(subscription.next_due_date);
    if (dueDate < today || dueDate > lastReminderDay) continue;

    const dueMorning = new Date(dueDate);
    dueMorning.setHours(9, 0, 0, 0);
    const dayBeforeMorning = new Date(dueMorning);
    dayBeforeMorning.setDate(dayBeforeMorning.getDate() - 1);
    const scheduledAt = dayBeforeMorning > now
      ? dayBeforeMorning
      : dueMorning > now
        ? dueMorning
        : undefined;
    if (!scheduledAt) continue;

    const id = notificationId(subscription.id);
    if (usedIds.has(id)) throw new Error("Subscription notification identifiers collided.");
    usedIds.add(id);
    plan.push({ id, scheduledAt });
  }

  return plan;
}

export async function syncAndroidSubscriptionNotifications(
  preferences: SubscriptionReminderPreference,
  subscriptions: SubscriptionReminderRecord[],
) {
  if (!isAndroidNotificationPlatform()) return "not-android" as const;

  const pendingNotifications = await pending();
  const managed = pendingNotifications.filter((item) => item.title === notificationTitle);
  const cancelManaged = async () => {
    if (managed.length > 0) await cancel(managed.map((item) => item.id));
  };

  if (!preferences.android_subscription_notifications_enabled) {
    await cancelManaged();
    return "disabled" as const;
  }

  const permissionGranted = await isPermissionGranted();
  if (!permissionGranted) {
    await cancelManaged();
    return "permission-denied" as const;
  }

  const plan = buildSubscriptionReminderPlan(
    subscriptions,
    preferences.subscription_reminder_days,
    new Date(),
  );
  const occupiedIds = new Set(
    pendingNotifications
      .filter((item) => item.title !== notificationTitle)
      .map((item) => item.id),
  );
  for (const reminder of plan) {
    if (occupiedIds.has(reminder.id)) {
      throw new Error("A subscription notification identifier conflicts with another pending notification.");
    }
  }

  await cancelManaged();
  for (const reminder of plan) {
    await sendNotification({
      id: reminder.id,
      title: notificationTitle,
      body: notificationBody,
      schedule: Schedule.at(reminder.scheduledAt, false, true),
    });
  }
  return "scheduled" as const;
}
