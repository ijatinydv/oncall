import { NextRequest } from 'next/server';
import { getDomain, publicError } from '@/lib/db';
import { privateJson, requireOperator } from '@/lib/http';

// the incident index is visible only to the signed-in demo operator
export async function GET(request: NextRequest) {
  const denied = requireOperator(request);
  if (denied) return denied;
  try {
    return privateJson({ incidents: await getDomain().listIncidents() });
  } catch (error) {
    const safe = publicError(error);
    return privateJson({ error: safe.message }, safe.status);
  }
}
