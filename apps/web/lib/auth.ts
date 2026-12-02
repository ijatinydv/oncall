import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';

// the operator session must expire even when a browser remains open
const SESSION_SECONDS = 8 * 60 * 60;

// fixed-length hashes let password comparison avoid leaking matching prefixes
export function safeEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

// missing or weak configuration must never silently enable the workspace
export function authConfigured(): boolean {
  return (process.env.OPERATOR_PASSWORD?.length ?? 0) >= 16 && (process.env.SESSION_SECRET?.length ?? 0) >= 32;
}

// the signed expiry prevents the browser from granting itself operator access
export function createSession(): string {
  if (!authConfigured()) throw new Error('Operator authentication is not configured');
  const expiry = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  const signature = createHmac('sha256', process.env.SESSION_SECRET!).update(expiry).digest('base64url');
  return `${expiry}.${signature}`;
}

// every protected request independently verifies the server-issued session
export function isAuthenticated(request: NextRequest): boolean {
  if (!authConfigured()) return false;
  const token = request.cookies.get('oncall_session')?.value;
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2 || !/^\d+$/.test(parts[0])) return false;
  const expiry = Number(parts[0]);
  if (!Number.isSafeInteger(expiry) || expiry <= Math.floor(Date.now() / 1000)) return false;
  const expected = createHmac('sha256', process.env.SESSION_SECRET!).update(parts[0]).digest('base64url');
  return safeEqual(parts[1], expected);
}

// cross-origin browser requests cannot authorize mutations with ambient cookies
export function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!origin || !host) return false;
  try {
    const url = new URL(origin);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.host === host;
  } catch {
    return false;
  }
}
