import { Pool } from 'pg';
import { createDomain, DomainError } from '../../../packages/domain';

// the shared pool avoids opening a new database connection for every request
const poolCache = globalThis as typeof globalThis & { oncallPool?: Pool };

// database access stays on the server and fails closed without a connection string
export function getDomain(allowDecision = false) {
  if (!process.env.DATABASE_URL) throw new Error('Database is not configured');
  const pool = poolCache.oncallPool ?? new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 5000 });
  poolCache.oncallPool = pool;
  return createDomain({ pool, authorizeDecision: allowDecision ? ({ actorId }) => actorId === 'operator' : undefined });
}

// expected domain errors are safe to show while infrastructure errors remain private
export function publicError(error: unknown): { message: string; status: number } {
  if (error instanceof DomainError) return { message: error.message, status: error.statusCode };
  return { message: 'The incident service is unavailable. Check the server configuration and database.', status: 503 };
}
