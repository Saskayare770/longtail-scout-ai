import type { Client } from "@libsql/client";

/**
 * The columns each table has, read in one round trip (a missing table reads
 * as an empty set). Table names are constants from the schema modules, never
 * input.
 */
export async function tableColumns(client: Client, tables: readonly string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (tables.length === 0) return out;
  const results = await client.batch(
    tables.map((table) => `PRAGMA table_info(${table})`),
    "deferred",
  );
  tables.forEach((table, index) => {
    out.set(table, new Set((results[index].rows as unknown as Array<{ name: string }>).map((row) => String(row.name))));
  });
  return out;
}
