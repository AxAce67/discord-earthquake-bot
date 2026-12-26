import { loadConfig } from "../src/config/env.js";
import { DatabaseBackup } from "../src/services/database-backup.js";
import { createDatabase } from "../src/storage/database.js";
import { renderQuakeMap } from "../src/ui/quake-map.js";
import { createTestEvent } from "../src/ui/quake-message.js";
import { createLogger } from "../src/utils/logger.js";

// Fails when the image lacks fonts, map data, native modules or a writable data directory.
const config = loadConfig({ DISCORD_TOKEN: "unused", DISCORD_CLIENT_ID: "unused", ...process.env });
const map = await renderQuakeMap(createTestEvent("ja"), "ja", true);
if (!map) {
  throw new Error("No map was drawn");
}
const database = await createDatabase(config.DATABASE_URL);
await new DatabaseBackup(database, config.DATABASE_URL, createLogger(config)).run();
await database.close();
console.log(`Drew a map of ${map.length} bytes and backed up the database`);
