// Building blocks for Ora's action catalog (ora-catalog.ts): the entry
// shape and short helpers, shared by the per-role catalog files.

export type Role = "client" | "freelancer" | "admin";
type Param = { type: "string" | "integer" | "number" | "boolean" | "array"; says: string; uuid?: boolean; items?: "string"; values?: string[] };

export type CatalogEntry = {
  name: string;
  via: "rpc" | "select" | "insert" | "update" | "delete";
  table?: string;
  roles: Role[];
  change: boolean;
  says: string;
  params: Record<string, Param>;
  required: string[];
  // select only: what Ora may read, filter on and sort by.
  columns?: string[];
  filters?: string[];
  order?: string;
  // insert / update / delete: the column set to the person's own user id
  // (and matched on update/delete), and the id param that picks the row.
  owner?: string;
  key?: string;
  // Extra words people use for this, to help the search.
  words?: string;
  // admin only: the admin permission the action needs (the function checks it
  // too), and whether it asks for a fresh authenticator code first.
  permission?: string;
  stepUp?: boolean;
};

export const id = (says: string): Param => ({ type: "string", uuid: true, says });
export const text = (says: string, values?: string[]): Param => ({ type: "string", says, ...(values ? { values } : {}) });
export const int = (says: string): Param => ({ type: "integer", says });
export const bool = (says: string): Param => ({ type: "boolean", says });
export const list = (says: string): Param => ({ type: "array", items: "string", says });
export const cents = (says: string): Param => ({ type: "integer", says: `${says}, in US cents ($12.50 is 1250)` });
export const when = (says: string): Param => ({ type: "string", says: `${says}, ISO 8601 date-time` });

export function rpc(name: string, roles: Role[], change: boolean, says: string, params: Record<string, Param> = {}, required: string[] = Object.keys(params), words = ""): CatalogEntry {
  return { name, via: "rpc", roles, change, says, params, required, words };
}

/** An admin action: like rpc(), plus the permission it needs and whether it asks for a fresh code. */
export function adminRpc(name: string, permission: string, change: boolean, says: string, params: Record<string, Param> = {}, required: string[] = Object.keys(params), { stepUp = false, words = "" }: { stepUp?: boolean; words?: string } = {}): CatalogEntry {
  return { name, via: "rpc", roles: ["admin"], change, says, params, required, words, permission, stepUp };
}
export function table(name: string, roles: Role[], says: string, columns: string[], filters: string[], order: string, words = ""): CatalogEntry {
  return { name, via: "select", table: name, roles, change: false, says, params: {}, required: [], columns, filters, order, words };
}

/**
 * A change the app's screens make straight on a table (profile, portfolio,
 * settings). Only the listed params can be written; row-level security
 * still decides whether the row is the person's.
 */
export function write(table: string, op: "insert" | "update" | "delete", roles: Role[], says: string, params: Record<string, Param>, required: string[], { owner, key, words = "" }: { owner?: string; key?: string; words?: string } = {}): CatalogEntry {
  return { name: `${table}_${op}`, via: op, table, roles, change: true, says, params, required, owner, key, words };
}

export const BOTH: Role[] = ["client", "freelancer"];
export const CLIENT: Role[] = ["client"];
export const FREELANCER: Role[] = ["freelancer"];
export const ADMIN: Role[] = ["admin"];

/** A table read pinned to the person's own rows (the table also holds other people's public rows). */
export const mine = (entry: CatalogEntry, column: string): CatalogEntry => ({ ...entry, owner: column, says: entry.says.replace(/\s*Filter by [^.]*\.\s*/g, " ").trim() });
