import { loadConfig } from "../src/config/env.js";
import { createDatabase } from "../src/storage/database.js";
import { DeliveryTimingRepository } from "../src/storage/repositories.js";
import type { DeliveryTiming } from "../src/services/delivery-timing.js";

const seconds = (from: number | null, to: number | null): number | null =>
  from === null || to === null ? null : (to - from) / 1000;

function summarize(values: (number | null)[]): string {
  const known = values.filter((value) => value !== null).sort((a, b) => a - b);
  const at = (ratio: number): string => (known[Math.min(known.length - 1, Math.floor(known.length * ratio))] ?? 0).toFixed(2);
  return known.length === 0 ? "-" : `${at(0.5)} / ${at(0.95)}`;
}

const days = Number(process.argv[2] ?? 30);
const database = await createDatabase(loadConfig().DATABASE_URL);
const timings = await new DeliveryTimingRepository(database).listSince(Date.now() - days * 24 * 60 * 60 * 1000);
await database.close();

const groups = Map.groupBy(timings, ({ source, kind }) => `${source} ${kind}`);
console.log(`${timings.length} updates in the last ${days} days. Seconds, median / 95th percentile.`);
console.table(
  Object.fromEntries(
    [...groups].map(([name, group]) => {
      const column = (measure: (timing: DeliveryTiming) => number | null) => summarize(group.map(measure));
      return [
        name,
        {
          updates: group.length,
          "announced → received": column((t) => seconds(t.issuedAt, t.receivedAt)),
          "relayed → received": column((t) => seconds(t.relayedAt, t.receivedAt)),
          "received → first post": column((t) => seconds(t.receivedAt, t.firstPostedAt)),
          "received → last post": column((t) => seconds(t.receivedAt, t.lastPostedAt)),
          "received → map": column((t) => seconds(t.receivedAt, t.mapPostedAt))
        }
      ];
    })
  )
);
