import type { NextRequest } from 'next/server';
import { publicConfig } from '@/lib/config';
import { createClient } from '@/lib/supabase/server';

type Context = { params: Promise<{ route?: string[] }> };
async function forward(request: NextRequest, context: Context) {
  const path = ((await context.params).route ?? []).join('/');
  const post = request.method === 'POST';
  if (
    path &&
    !(post ? /^[\da-f-]{36}\/cancel$/ : /^[\da-f-]{36}(?:\/events|\/firmware\/(?:uno|mega))?$/).test(path)
  )
    return new Response(null, { status: 404 });
  const origin = request.headers.get('origin');
  if (
    post &&
    (request.headers.get('sec-fetch-site') === 'cross-site' ||
      !request.headers.get('content-type')?.startsWith('application/json') ||
      (origin !== null && (!URL.canParse(origin) || new URL(origin).host !== request.headers.get('host'))))
  )
    return new Response(null, { status: 403 });
  const session = (await (await createClient()).auth.getSession()).data.session;
  if (!session) return new Response(null, { status: 401 });
  if (Number(request.headers.get('content-length') ?? 0) > 640000) return new Response(null, { status: 413 });
  const body = post ? await request.text() : undefined;
  if (body && body.length > 640000) return new Response(null, { status: 413 });
  const stream = path.endsWith('/events');
  const url =
    publicConfig.apiUrl.replace(/\/api\/rpc$/, '') +
    '/api/arduino/builds' +
    (path ? '/' + path : '') +
    request.nextUrl.search;
  const res = await fetch(url, {
    method: request.method,
    body,
    redirect: 'error',
    cache: 'no-store',
    signal: request.signal,
    headers: {
      Authorization: 'Bearer ' + session.access_token,
      ...(post ? { 'Content-Type': 'application/json' } : {}),
      ...(stream ? { Accept: 'text/event-stream' } : {}),
    },
  });
  return new Response(res.body, {
    status: res.status,
    headers: {
      'Content-Type': res.headers.get('content-type') ?? 'application/json',
      'Cache-Control': 'private, no-store, no-transform',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Accel-Buffering': 'no',
    },
  });
}
export { forward as GET, forward as POST };
