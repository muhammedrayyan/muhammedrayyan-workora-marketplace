import { env } from "cloudflare:workers";
import { defineRelations } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

// Drizzle 1.0 replaced the `schema` option with `relations`; defineRelations
// registers every table so `db.query.<table>` keeps working once tables exist.
const relations = defineRelations(schema);

export function getDb() {
  if (!env.DB) {
    throw new Error(
      "Cloudflare D1 binding `DB` is unavailable. Set the `d1` field in .openai/hosting.json to `DB` or let your control plane inject the real binding values before using the database."
    );
  }

  return drizzle(env.DB, { relations });
}
