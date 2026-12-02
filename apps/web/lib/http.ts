import { NextRequest, NextResponse } from 'next/server';
import { authConfigured, isAuthenticated, isSameOrigin } from '@/lib/auth';

// all incident endpoints require an operator session before accessing data
export function requireOperator(request: NextRequest, mutation = false): NextResponse | null {
  if (!authConfigured()) return NextResponse.json({ error: 'Operator authentication is not configured' }, { status: 503 });
  if (!isAuthenticated(request)) return NextResponse.json({ error: 'Operator sign-in required' }, { status: 401 });
  if (mutation && !isSameOrigin(request)) return NextResponse.json({ error: 'Invalid request origin' }, { status: 403 });
  return null;
}

// incident responses must not be cached in shared browser or proxy storage
export function privateJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}
