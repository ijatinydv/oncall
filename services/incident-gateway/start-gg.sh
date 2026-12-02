#!/bin/sh
set -eu
cd "$(dirname "$0")"

if [ -z "${GC_PROJECT_KEY:-}" ] && [ "${GG_ALLOW_STANDALONE:-0}" != 1 ]; then
  printf '%s\n' 'GC_PROJECT_KEY is required; set GG_ALLOW_STANDALONE=1 only for isolated local testing' >&2
  exit 1
fi

set -- ./package.json \
  --runtime nodejs \
  --types IncidentGateway \
  --methods listIncidents,getIncident,getEvidence,getRunbook,proposeIncidentAction \
  --port "${GG_PORT:-8080}" \
  --httpPort "${GG_HTTP_PORT:-8081}" \
  --verbosity "${GG_VERBOSITY:-warning}"

if [ -z "${GC_PROJECT_KEY:-}" ]; then
  set -- "$@" --noVersioning
fi

exec "${GG_BIN:-.local/bin/gg}" "$@"
