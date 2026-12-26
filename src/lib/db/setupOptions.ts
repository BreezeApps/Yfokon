import { type SqlDb } from "./sql";

/**
 * The function `setupOptions` checks and creates default options in a database if they do not already
 * exist.
 */
export async function setupOptions(db: SqlDb) {
  if ((await getOptionByKey("version", db)) === null) {
    try {
      await createOption("version", "", db);
    } catch {
      console.log("Error createOptions version");
    }
  }
  if ((await getOptionByKey("notifications", db)) === null) {
    try {
      await createOption("notifications", "false", db);
    } catch {
      console.log("Error createOptions notifications");
    }
  }
  if ((await getOptionByKey("firstStart", db)) === null) {
    try {
      await createOption("firstStart", "true", db);
    } catch {
      console.log("Error createOptions firstStart");
    }
  }
}

async function createOption(
  key: string,
  value: string,
  db: SqlDb
): Promise<void> {
  await db.execute("INSERT INTO options (key, value) VALUES (?, ?);", [
    key,
    value,
  ]);
}

async function getOptionByKey(
  key: string,
  db: SqlDb
): Promise<string | null> {
  const result: { value: string }[] = await db.select(
    "SELECT value FROM options WHERE key = ?;",
    [key]
  );
  return result.length > 0 ? result[0].value : null;
}
