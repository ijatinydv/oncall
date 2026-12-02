'use strict';

// loads the static Gateway surface without opening database connections
const { IncidentGateway } = require('../index');

// verifies that only the five planned methods are exposed as static tools
require('node:test').test('exposes only the allowed incident MCP methods', () => {
  const methods = Object.getOwnPropertyNames(IncidentGateway)
    .filter((name) => !['length', 'name', 'prototype'].includes(name))
    .sort();

  require('node:assert/strict').deepEqual(methods, [
    'getEvidence',
    'getIncident',
    'getRunbook',
    'listIncidents',
    'proposeIncidentAction',
  ]);
});
