import { NextRequest, NextResponse } from 'next/server';
import { authConfigured, createSession, isSameOrigin, safeEqual } from '@/lib/auth';

// a bounded local throttle slows password guessing without claiming distributed protection
const attempts = new Map<string, { count: number; until: number }>();

// only a same-origin request with the configured password receives an operator session
export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: 'Invalid request origin' }, { status: 403 });
  if (!authConfigured()) return NextResponse.json({ error: 'Operator authentication is not configured' }, { status: 503 });
  const key = 'operator';
  const now = Date.now();
  const attempt = attempts.get(key);
  if (attempt && attempt.until > now && attempt.count >= 10) return NextResponse.json({ error: 'Too many attempts. Try again shortly.' }, { status: 429 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }); }
  const password = typeof body === 'object' && body !== null && 'password' in body ? body.password : null;
  if (typeof password !== 'string' || password.length > 1024 || !safeEqual(password, process.env.OPERATOR_PASSWORD!)) {
    const previous = attempt && attempt.until > now ? attempt : { count: 0, until: now + 60_000 };
    attempts.set(key, { ...previous, count: previous.count + 1 });
    return NextResponse.json({ error: 'Invalid password' }, { status: 401 });
  }
  attempts.delete(key);
  const response = NextResponse.json({ ok: true });
  response.cookies.set('oncall_session', createSession(), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 8 * 60 * 60 });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

// ending a session removes the browser credential without mutating incident data
export async function DELETE(request: NextRequest) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: 'Invalid request origin' }, { status: 403 });
  const response = NextResponse.json({ ok: true });
  response.cookies.set('oncall_session', '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 0 });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
