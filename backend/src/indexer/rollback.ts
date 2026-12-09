import type pg from 'pg';
import { setMeta } from '../db/index.js';

/**
 * Removes every block at or above `height` (used when the node reorganizes the
 * chain) and puts outputs, balances and inscription locations back the way
 * they were at height - 1.
 */
export async function rollbackTo(client: pg.PoolClient, height: number): Promise<void> {
  // Inscriptions created in the removed blocks disappear; their numbers are reused.
  await client.query('DELETE FROM inscriptions WHERE genesis_height >= $1', [height]);
  await client.query('DELETE FROM inscription_transfers WHERE block_height >= $1', [height]);
  // Older inscriptions that moved in the removed blocks go back to their last earlier location.
  await client.query(
    `UPDATE inscriptions i
        SET location_txid = t.txid, location_vout = t.vout, location_offset = t."offset",
            location_height = t.block_height, address = t.address, output_value = t.value, lost = t.lost,
            transfer_count = t.n - 1
       FROM (
         SELECT DISTINCT ON (inscription_id) inscription_id, txid, vout, "offset", block_height, address, value, lost,
                count(*) OVER (PARTITION BY inscription_id) AS n
           FROM inscription_transfers
          WHERE inscription_id IN (SELECT id FROM inscriptions WHERE location_height >= $1)
          ORDER BY inscription_id, seq DESC
       ) t
      WHERE i.id = t.inscription_id`,
    [height],
  );

  await client.query(
    `UPDATE addresses a
        SET received = a.received - d.r, sent = a.sent - d.s, tx_count = a.tx_count - d.c
       FROM (SELECT address, sum(received) AS r, sum(sent) AS s, count(*) AS c
               FROM address_txs WHERE block_height >= $1 GROUP BY address) d
      WHERE a.address = d.address`,
    [height],
  );
  await client.query('DELETE FROM address_txs WHERE block_height >= $1', [height]);
  await client.query('DELETE FROM addresses WHERE tx_count <= 0');
  await client.query(
    `UPDATE addresses a
        SET last_height = COALESCE((SELECT max(block_height) FROM address_txs t WHERE t.address = a.address), a.first_height)
      WHERE a.last_height >= $1`,
    [height],
  );

  await client.query('UPDATE outputs SET spent_txid = NULL, spent_vin = NULL, spent_height = NULL WHERE spent_height >= $1', [height]);
  await client.query('DELETE FROM outputs WHERE block_height >= $1', [height]);
  await client.query('DELETE FROM txs WHERE block_height >= $1', [height]);
  await client.query('DELETE FROM runestones WHERE block_height >= $1', [height]);
  await client.query('DELETE FROM blocks WHERE height >= $1', [height]);

  const tip = await client.query('SELECT height, hash FROM blocks ORDER BY height DESC LIMIT 1');
  if (tip.rows[0]) {
    await setMeta('tip_height', String(tip.rows[0].height), client);
    await setMeta('tip_hash', tip.rows[0].hash, client);
  } else {
    await client.query("DELETE FROM meta WHERE key IN ('tip_height', 'tip_hash')");
  }
}
