import { isPermissionGranted, requestPermission } from "@tauri-apps/plugin-notification";
import { type DataStore } from "@/lib/db/dataStore";
import { type DatabaseService } from "@/lib/db/dbClass";
import { chooseDbFolder, getDbPath, setDbFolder } from "@/lib/db/dbManager";
import {
  areNotificationsEnabled,
  canScheduleNotifications,
  scheduleDueNotifications,
  watchDueTasks,
} from "@/lib/dueNotifications";

const database = (data: DataStore) => data as DatabaseService;

async function askPermission() {
  if (!(await isPermissionGranted())) await requestPermission();
}

export const notifications: {
  areEnabled: () => Promise<boolean>;
  askPermission: () => Promise<void>;
  update: (data: DataStore) => void;
  watch: (data: DataStore) => () => void;
} | null = {
  areEnabled: areNotificationsEnabled,
  askPermission,
  update: (data) => {
    if (canScheduleNotifications) scheduleDueNotifications(database(data));
  },
  watch: (data) => (canScheduleNotifications ? () => {} : watchDueTasks(database(data))),
};

export const hasWidget: boolean = /Android/i.test(navigator.userAgent);

export const dataFile: {
  getPath: () => Promise<string>;
  choose: () => Promise<string | null>;
  move: (data: DataStore, newPath: string, reloadDb: () => Promise<void>) => Promise<void>;
  backup: (data: DataStore) => Promise<boolean | null>;
} | null = {
  getPath: getDbPath,
  choose: chooseDbFolder,
  move: (data, newPath, reloadDb) =>
    setDbFolder({ dbService: database(data), newPath, reloadDb }),
  backup: (data) => database(data).createBackup(),
};
