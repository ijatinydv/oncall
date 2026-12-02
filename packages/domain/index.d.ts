import type { Pool } from 'pg';

// supported actions constrain proposal payloads to the synthetic oncall demo
export type ActionType = 'pause_rollout' | 'prepare_rollback' | 'increase_monitoring';

// proposal states describe the durable human review lifecycle
export type ProposalStatus = 'pending' | 'approved' | 'rejected';

// decisions distinguish authenticated app-server choices from agent drafts
export type Decision = 'approve' | 'reject';

// incident records provide stable context to Next.js and Node callers
export interface Incident {
  id: string;
  service: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: 'open' | 'investigating' | 'mitigating' | 'resolved';
  summary: string;
  isSynthetic: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// evidence records retain source attribution and bounded chronological content
export interface Evidence {
  id: string;
  incidentId: string;
  kind: 'alert' | 'deployment' | 'log' | 'metric' | 'event';
  source: string;
  occurredAt: Date;
  content: string;
  isSynthetic: boolean;
}

// runbook records include version identity for reproducible incident context
export interface Runbook {
  id: string;
  service: string;
  version: number;
  content: string;
  isSynthetic: boolean;
  createdAt: Date;
}

// proposal records include evidence links needed to restore the review UI
export interface Proposal {
  id: string;
  incidentId: string;
  actionType: ActionType;
  arguments: Record<string, unknown>;
  rationale: string;
  evidenceIds: string[];
  status: ProposalStatus;
  createdAt: Date;
  resolvedAt: Date | null;
  resolvedBy: string | null;
}

// audit records provide a durable history for incident detail and decision views
export interface AuditEvent {
  id: string;
  incidentId: string;
  actor: string;
  eventType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

// simulated actions make approvals auditable without touching real infrastructure
export interface SimulatedAction {
  id: string;
  proposalId: string;
  incidentId: string;
  actionType: ActionType;
  arguments: Record<string, unknown>;
  executedBy: string;
  createdAt: Date;
  simulated: true;
}

// decision results bundle the proposal transition with its simulated effect and audit
export interface DecisionResult {
  proposal: Proposal;
  action: SimulatedAction | null;
  auditEvent: AuditEvent;
  replayed: boolean;
}

// domain errors expose stable machine codes without leaking database details
export class DomainError extends Error {
  code: string;
  statusCode: number;
}

// server configuration keeps authenticated decision policy out of gateway tools
export interface DomainOptions {
  pool: Pool;
  authorizeDecision?: (input: { actorId: string; decision: Decision; proposal: Proposal }) => boolean | Promise<boolean>;
}

// proposal input captures bounded arguments, citations, and a retry-stable key
export interface ProposeIncidentActionInput {
  incidentId: string;
  actionType: ActionType;
  arguments: Record<string, unknown>;
  rationale: string;
  evidenceIds: string[];
  idempotencyKey: string;
}

// decision input is for authenticated app-server requests only
export interface DecideProposalInput {
  proposalId: string;
  actorId: string;
  decision: Decision;
  idempotencyKey: string;
}

// domain service surface separates gateway-safe drafts from app-only decisions
export interface DomainService {
  listIncidents(input?: { limit?: number }): Promise<Incident[]>;
  getIncident(input: { incidentId: string }): Promise<Incident | null>;
  getEvidence(input: { incidentId: string; limit?: number }): Promise<Evidence[]>;
  getRunbook(input: { service: string }): Promise<Runbook | null>;
  proposeIncidentAction(input: ProposeIncidentActionInput): Promise<Proposal & { replayed: boolean }>;
  listProposals(input: { incidentId: string; limit?: number }): Promise<Proposal[]>;
  decideProposal(input: DecideProposalInput): Promise<DecisionResult>;
  getAuditEvents(input: { incidentId: string; limit?: number }): Promise<AuditEvent[]>;
}

// action types are exported for validation and tool-schema construction
export const ACTION_TYPES: readonly ActionType[];

// factory returns one shared domain surface backed by the caller's pg pool
export function createDomain(options: DomainOptions): DomainService;

// migration initializes schema once under a database advisory lock
export function migrate(pool: Pool): Promise<{ applied: boolean; migration: string }>;

// seed inserts only labeled synthetic incident, evidence, and runbook records
export function seed(pool: Pool): Promise<{ incidentId: string; evidenceCount: number; runbookId: string; isSynthetic: true }>;
