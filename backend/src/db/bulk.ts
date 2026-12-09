import type pg from 'pg';

/**
 * Inserts many rows with one statement per chunk using unnest() over typed
 * arrays, which is much faster than one INSERT per row.
 */
export async function bulkInsert(
  client: pg.PoolClient,
  table: string,
  columns: { name: string; type: string }[],
  rows: unknown[][],
  suffix = '',
  chunk = 5000,
): Promise<void> {
  for (let start = 0; start < rows.length; start += chunk) {
    const part = rows.slice(start, start + chunk);
    const arrays = columns.map((_, c) => part.map((r) => r[c]));
    const cols = columns.map((c) => (c.name === 'offset' ? '"offset"' : c.name)).join(', ');
    const params = columns.map((c, i) => `$${i + 1}::${c.type}[]`).join(', ');
    await client.query(`INSERT INTO ${table} (${cols}) SELECT * FROM unnest(${params}) ${suffix}`, arrays);
  }
}
