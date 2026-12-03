import type { HttpRequest, HttpResponseInit } from '@azure/functions'

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export function allowedOrigin(request: HttpRequest): string | undefined {
  const origin = request.headers.get('origin')
  if (!origin) return undefined
  const allowed = (process.env.TRACKFORGE_ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim())
  if (origin === '*' || !allowed.includes(origin)) throw new HttpError(403, 'Origin not allowed.')
  return origin
}

export function response(status: number, body?: unknown, origin?: string): HttpResponseInit {
  return {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      ...(origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type', Vary: 'Origin' } : {}),
    },
    ...(body === undefined ? {} : { jsonBody: body }),
  }
}

export async function readBody(request: HttpRequest, maxLength = 16384): Promise<Record<string, unknown>> {
  const raw = await request.text()
  if (raw.length > maxLength) throw new HttpError(413, 'Request too large.')
  let body: unknown
  try { body = JSON.parse(raw) } catch { throw new HttpError(400, 'Invalid JSON.') }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, 'Expected an object.')
  return body as Record<string, unknown>
}
