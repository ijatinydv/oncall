'use strict';

const { Pool } = require('pg');
const { migrate, seed } = require('../packages/domain');

// initialization makes a fresh demo database usable without resetting existing decisions
async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await migrate(pool);
    const result = await seed(pool);
    console.log(`Demo database initialized for incident ${result.incidentId}`);
  } finally {
    await pool.end();
  }
}

main().catch(() => { console.error('Database initialization failed; check DATABASE_URL and PostgreSQL availability.'); process.exitCode = 1; });
