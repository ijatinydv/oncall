'use strict';

const { Pool } = require('pg');
const fixture = require('../packages/domain/seed-data.json');
const { migrate, seed } = require('../packages/domain');

// reset is restricted to the known synthetic incident and requires an explicit confirmation
async function main() {
  if (process.argv.length !== 3 || process.argv[2] !== '--confirm-synthetic-only') {
    throw new Error('Pass --confirm-synthetic-only to remove the synthetic incident review history');
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await migrate(pool);
    await seed(pool);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const incident = await client.query('SELECT is_synthetic FROM incidents WHERE id = $1 FOR UPDATE', [fixture.incident.id]);
      const unsafe = await client.query('SELECT 1 FROM evidence WHERE incident_id = $1 AND NOT is_synthetic LIMIT 1', [fixture.incident.id]);
      if (incident.rows.length !== 1 || !incident.rows[0].is_synthetic || unsafe.rowCount) {
        throw new Error('Refusing to reset an incident containing non-synthetic data');
      }
      await client.query('DELETE FROM proposal_evidence WHERE incident_id = $1', [fixture.incident.id]);
      await client.query('DELETE FROM proposals WHERE incident_id = $1', [fixture.incident.id]);
      await client.query('DELETE FROM audit_events WHERE incident_id = $1', [fixture.incident.id]);
      await client.query('DELETE FROM investigations WHERE incident_id = $1', [fixture.incident.id]);
      await client.query('UPDATE incidents SET status = $2, updated_at = created_at WHERE id = $1', [fixture.incident.id, fixture.incident.status]);
      await client.query('COMMIT');
      console.log('Synthetic incident review history reset.');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => { console.error(error.message.startsWith('Pass ') || error.message.startsWith('Refusing ') || error.message === 'DATABASE_URL is required' ? error.message : 'Demo reset failed; verify the database and try again.'); process.exitCode = 1; });
