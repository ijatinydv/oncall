import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { getDomain, publicError } from '@/lib/db';
import { privateJson, requireOperator } from '@/lib/http';

// a verified operator can record one repeatable decision without giving the agent approval access
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const denied = requireOperator(request, true);
  if (denied) return denied;
  let decision: unknown;
  try { decision = (await request.json())?.decision; } catch { return privateJson({ error: 'Invalid request' }, 400); }
  if (decision !== 'approved' && decision !== 'rejected') return privateJson({ error: 'Choose approve or reject' }, 400);
  try {
    const { id } = await context.params;
    const idempotencyKey = createHash('sha256').update(`operator:${id}:${decision}`).digest('hex');
    const result = await getDomain(true).decideProposal({ proposalId: id, actorId: 'operator', decision: decision === 'approved' ? 'approve' : 'reject', idempotencyKey });
    return privateJson(result);
  } catch (error) {
    const safe = publicError(error);
    return privateJson({ error: safe.message }, safe.status);
  }
}
