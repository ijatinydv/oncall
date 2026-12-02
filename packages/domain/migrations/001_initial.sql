CREATE TABLE incidents (
  id text PRIMARY KEY,
  service text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  status text NOT NULL CHECK (status IN ('open', 'investigating', 'mitigating', 'resolved')),
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 2000),
  is_synthetic boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE evidence (
  id text PRIMARY KEY,
  incident_id text NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('alert', 'deployment', 'log', 'metric', 'event')),
  source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 200),
  occurred_at timestamptz NOT NULL,
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 4000),
  is_synthetic boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, incident_id)
);

CREATE INDEX evidence_incident_timeline_idx ON evidence (incident_id, occurred_at, id);

CREATE TABLE runbooks (
  id text PRIMARY KEY,
  service text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 20000),
  is_synthetic boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (service, version)
);

CREATE TABLE investigations (
  id text PRIMARY KEY,
  incident_id text NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  model_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE proposals (
  id text PRIMARY KEY,
  incident_id text NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  action_type text NOT NULL CHECK (action_type IN ('pause_rollout', 'prepare_rollback', 'increase_monitoring')),
  arguments jsonb NOT NULL CHECK (jsonb_typeof(arguments) = 'object'),
  rationale text NOT NULL CHECK (char_length(rationale) BETWEEN 1 AND 2000),
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by text,
  UNIQUE (id, incident_id)
);

CREATE TABLE proposal_evidence (
  proposal_id text NOT NULL,
  incident_id text NOT NULL,
  evidence_id text NOT NULL,
  PRIMARY KEY (proposal_id, evidence_id),
  FOREIGN KEY (proposal_id, incident_id) REFERENCES proposals(id, incident_id) ON DELETE CASCADE,
  FOREIGN KEY (evidence_id, incident_id) REFERENCES evidence(id, incident_id) ON DELETE RESTRICT
);

CREATE TABLE simulated_actions (
  id text PRIMARY KEY,
  proposal_id text NOT NULL UNIQUE,
  incident_id text NOT NULL,
  action_type text NOT NULL CHECK (action_type IN ('pause_rollout', 'prepare_rollback', 'increase_monitoring')),
  arguments jsonb NOT NULL CHECK (jsonb_typeof(arguments) = 'object'),
  executed_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (proposal_id, incident_id) REFERENCES proposals(id, incident_id) ON DELETE CASCADE
);

CREATE TABLE audit_events (
  id text PRIMARY KEY,
  incident_id text NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  actor text NOT NULL,
  event_type text NOT NULL,
  target_id text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_events_incident_timeline_idx ON audit_events (incident_id, created_at, id);
