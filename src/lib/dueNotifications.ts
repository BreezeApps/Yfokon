import { invoke } from "@tauri-apps/api/core";
import {
  cancelAll,
  createChannel,
  Importance,
  isPermissionGranted,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { t } from "i18next";
import { type DatabaseService } from "./db/dbClass";
import { getExclusions } from "./exclusions";
import { getConfig, setConfig } from "@/platform/tauri/config";
import { getDate } from "./i18n";
import { isMobile } from "./platform";
import { type Task } from "./types/Task";

const CHANNEL_ID = "due-tasks";
const MAX_SCHEDULED = 60;
const MAX_MISSED = 3;

export async function areNotificationsEnabled(): Promise<boolean> {
  return (await getConfig("notifications")) !== false;
}

function describe(task: Task) {
  return {
    title: task.names || t("task"),
    body: `${t("Duedate")} : ${getDate(task.due_date!)}`,
  };
}

async function replaceScheduled(dbService: DatabaseService) {
  await cancelAll();
  if (!(await areNotificationsEnabled())) return;

  const excluded = await getExclusions(dbService, "notifications");
  const tasks = await dbService.getTasksDue(new Date(), null, MAX_SCHEDULED, excluded);
  if (tasks.length === 0) return;
  await createChannel({
    id: CHANNEL_ID,
    name: t("Due_Tasks"),
    importance: Importance.High,
  });
  const notifications = tasks.map((task) => {
    const notification = {
      id: task.id,
      ...describe(task),
      channelId: CHANNEL_ID,
      icon: "ic_notification",
      autoCancel: true,
      schedule: {
        at: {
          date: new Date(task.due_date!).toISOString(),
          repeating: false,
          allowWhileIdle: true,
        },
      },
    };
    return { ...notification, sourceJson: JSON.stringify(notification) };
  });
  await invoke("plugin:notification|batch", { notifications });
}

let pendingSync: Promise<void> = Promise.resolve();

export function scheduleDueNotifications(dbService: DatabaseService) {
  pendingSync = pendingSync
    .then(() => replaceScheduled(dbService))
    .catch((e) => console.error("Failed to schedule notifications:", e));
}

async function notifyDue(dbService: DatabaseService) {
  const now = new Date();
  const lastCheck = await getConfig("lastDueCheck");
  await setConfig("lastDueCheck", now.toISOString());
  if (typeof lastCheck !== "string") return;
  if (!(await areNotificationsEnabled())) return;

  const excluded = await getExclusions(dbService, "notifications");
  const tasks = await dbService.getTasksDue(new Date(lastCheck), now, -1, excluded);
  if (tasks.length === 0 || !(await isPermissionGranted())) return;
  if (tasks.length > MAX_MISSED) {
    sendNotification({
      title: t("Due_Tasks"),
      body: t("Due_Tasks_Count", { number: tasks.length }),
    });
  } else {
    for (const task of tasks) sendNotification(describe(task));
  }
}

export function watchDueTasks(dbService: DatabaseService): () => void {
  let running = false;
  const check = async () => {
    if (running) return;
    running = true;
    try {
      await notifyDue(dbService);
    } catch (e) {
      console.error("Failed to check the due tasks:", e);
    } finally {
      running = false;
    }
  };
  check();
  const interval = setInterval(check, 15_000);
  return () => clearInterval(interval);
}

export const canScheduleNotifications = isMobile;
