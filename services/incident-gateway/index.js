'use strict';

// shares one connection pool across all gateway method calls
const { Pool } = require('pg');

// keeps gateway calls on the domain package validation and transaction paths
const { createDomain, migrate, seed } = require('../../packages/domain');

// avoids creating database connections until a tool is invoked
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
});

// makes every method use the same validated incident domain
const domain = createDomain({ pool });

// caches database setup so concurrent first calls do not race migrations
let domainInitialization;

// initializes synthetic demo data before any read or draft operation
async function getDomain() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required before incident tools can access Postgres');
  }

  if (!domainInitialization) {
    domainInitialization = (async () => {
      await migrate(pool);
      await seed(pool);
      return domain;
    })().catch((error) => {
      domainInitialization = undefined;
      throw error;
    });
  }

  return domainInitialization;
}

// exposes only incident reads and bounded draft creation through MCP
class IncidentGateway {
  // returns persisted incident summaries as JSON text for Gateway MCP clients
  static async listIncidents() {
    const api = await getDomain();
    return JSON.stringify(await api.listIncidents({}));
  }

  // loads one incident through the domain package validation path
  static async getIncident(incidentId) {
    const api = await getDomain();
    return JSON.stringify(await api.getIncident({ incidentId }));
  }

  // returns bounded chronological evidence for one incident as JSON text
  static async getEvidence(incidentId) {
    const api = await getDomain();
    return JSON.stringify(await api.getEvidence({ incidentId }));
  }

  // retrieves the current runbook for a service as JSON text
  static async getRunbook(service) {
    const api = await getDomain();
    return JSON.stringify(await api.getRunbook({ service }));
  }

  // creates a validated pending proposal without approving or executing it
  static async proposeIncidentAction(incidentId, actionType, argumentsJson, rationale, evidenceIdsJson, idempotencyKey) {
    const api = await getDomain();
    return JSON.stringify(await api.proposeIncidentAction({
      incidentId,
      actionType,
      arguments: JSON.parse(argumentsJson),
      rationale,
      evidenceIds: JSON.parse(evidenceIdsJson),
      idempotencyKey,
    }));
  }
}

// exposes the static methods as the package entry point
module.exports = { IncidentGateway };
