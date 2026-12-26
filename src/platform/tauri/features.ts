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

// The interface only knows a DataStore. Here, it always is the database.
const database = (data: DataStore) => data as DatabaseService;

async function askPermission() {
  if (!(await isPermissionGranted())) await requestPermission();
}

/** Notifications of the due tasks, or `null` where they do not exist. */
export const notifications: {
  areEnabled: () => Promise<boolean>;
  askPermission: () => Promise<void>;
  /** To call after each change of the tasks. */
  update: (data: DataStore) => void;
  /** Watches the due dates while the app is open. Returns how to stop. */
  watch: (data: DataStore) => () => void;
} | null = {
  areEnabled: areNotificationsEnabled,
  askPermission,
  update: (data) => {
    if (canScheduleNotifications) scheduleDueNotifications(database(data));
  },
  watch: (data) => (canScheduleNotifications ? () => {} : watchDueTasks(database(data))),
};

/** The file that holds the data, or `null` where there is none. */
export const dataFile: {
  getPath: () => Promise<string>;
  choose: () => Promise<string | null>;
  move: (data: DataStore, newPath: string, reloadDb: () => Promise<void>) => Promise<void>;
  /** Returns `null` when the user cancels. */
  backup: (data: DataStore) => Promise<boolean | null>;
} | null = {
  getPath: getDbPath,
  choose: chooseDbFolder,
  move: (data, newPath, reloadDb) =>
    setDbFolder({ dbService: database(data), newPath, reloadDb }),
  backup: (data) => database(data).createBackup(),
};
