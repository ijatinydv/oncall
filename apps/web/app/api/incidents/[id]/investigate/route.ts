import { NextRequest } from 'next/server';
import { investigateIncident } from '@/lib/agent';
import { getDomain, publicError } from '@/lib/db';
import { privateJson, requireOperator } from '@/lib/http';

// investigations run only for a signed-in operator and a known incident
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const denied = requireOperator(request, true);
  if (denied) return denied;
  let question: unknown;
  try { question = (await request.json())?.question; } catch { return privateJson({ error: 'Invalid request' }, 400); }
  if (typeof question !== 'string' || !question.trim() || question.length > 5000) return privateJson({ error: 'Enter a question of at most 5,000 characters' }, 400);
  try {
    const { id } = await context.params;
    const domain = getDomain();
    const incident = await domain.getIncident({ incidentId: id });
    if (!incident) return privateJson({ error: 'Incident not found' }, 404);
    const evidence = await domain.getEvidence({ incidentId: id });
    const result = await investigateIncident({ incidentId: id, question, evidence: evidence.map((item) => ({ ...item })), signal: request.signal });
    return privateJson(result);
  } catch (error) {
    if (error instanceof Error && /^(Missing server configuration:|MCP_AUTH_TOKEN is required|GC_MCP_URL must|The OpenAI Responses API|The incident investigation|The incident MCP|The Agents SDK|The investigation question|Evidence |Each evidence|Evidence IDs)/.test(error.message)) {
      return privateJson({ error: error.message }, 503);
    }
    const safe = publicError(error);
    return privateJson({ error: safe.message }, safe.status);
  }
}
