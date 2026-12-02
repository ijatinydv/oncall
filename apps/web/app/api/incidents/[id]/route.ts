import { NextRequest } from 'next/server';
import { getDomain, publicError } from '@/lib/db';
import { privateJson, requireOperator } from '@/lib/http';

// the room joins persisted evidence and decisions without exposing the database directly
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const denied = requireOperator(request);
  if (denied) return denied;
  try {
    const { id } = await context.params;
    const domain = getDomain();
    const incident = await domain.getIncident({ incidentId: id });
    if (!incident) return privateJson({ error: 'Incident not found' }, 404);
    const [evidence, runbook, proposals, audit] = await Promise.all([
      domain.getEvidence({ incidentId: id }), domain.getRunbook({ service: incident.service }),
      domain.listProposals({ incidentId: id }), domain.getAuditEvents({ incidentId: id }),
    ]);
    return privateJson({ incident, evidence, runbook, proposals, audit });
  } catch (error) {
    const safe = publicError(error);
    return privateJson({ error: safe.message }, safe.status);
  }
}
