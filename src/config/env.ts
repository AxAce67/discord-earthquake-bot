import { existsSync } from "node:fs";
import { z } from "zod";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const commaSeparatedNumbers = z.preprocess((value) => {
  if (typeof value !== "string") {
    return value;
  }

  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => Number(entry));
}, z.array(z.number().int().nonnegative()));

// z.coerce.boolean() would turn the string "false" into true.
const booleanFlag = z.preprocess((value) => (value === "" ? undefined : value), z.stringbool().default(false));

const envSchema = z.object({
  DISCORD_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: z.string().min(1),
  DATABASE_URL: z.string().min(1).default("./data/quake-bot.sqlite"),
  // Compose files pass unset variables as empty strings.
  HEALTH_PORT: z.preprocess((value) => (value === "" ? undefined : value), z.coerce.number().int().min(1).max(65535).optional()),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  P2PQUAKE_WS_URL: z.string().url().default("wss://api.p2pquake.net/v2/ws"),
  P2PQUAKE_HTTP_BASE_URL: z.string().url().default("https://api.p2pquake.net/v2"),
  P2PQUAKE_HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  P2PQUAKE_RECONNECT_DELAY_MS: z.coerce.number().int().positive().default(5000),
  P2PQUAKE_LOG_INCOMING: booleanFlag,
  YAHOO_BASE_URL: z.string().url().default("https://typhoon.yahoo.co.jp"),
  YAHOO_HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
  YAHOO_IMAGE_RETRY_DELAYS_MS: commaSeparatedNumbers.default([
    2000, 4000, 6000, 8000, 10000, 15000, 20000, 30000, 45000, 60000, 90000, 120000
  ]),
  JMA_LIST_URL: z.string().url().default("https://www.jma.go.jp/bosai/quake/data/list.json"),
  JMA_HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  JMA_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(60000)
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return envSchema.parse(env);
}
