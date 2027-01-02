import type { HttpRequest, HttpResponseInit } from '@azure/functions'

import { readBoundedText } from './boundedBody.js'
import { HttpError } from './httpError.js'
import { HTTP_STATUS } from './httpStatus.js'
export { HttpError } from './httpError.js'

export function allowedOrigin(request: HttpRequest): string | undefined {
  const origin = request.headers.get('origin')
  if (!origin) return undefined
  const allowed = (process.env.TRACKFORGE_ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim())
  if (origin === '*' || !allowed.includes(origin)) throw new HttpError(HTTP_STATUS.forbidden, 'Origin not allowed.')
  return origin
}

export function response(status: number, body?: unknown, origin?: string): HttpResponseInit {
  return {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      ...(origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-TrackForge-Client, X-TrackForge-Installation, X-TrackForge-Shop', Vary: 'Origin' } : {}),
    },
    // Azure Functions treats a top-level jsonBody: null as an absent body (SDK issue #325).
    ...(body === null && status === HTTP_STATUS.ok ? { body: 'null' } : body === undefined ? {} : { jsonBody: body }),
  }
}

export function retryResponse(body: { error: string; reason?: string }, origin?: string, seconds = 1): HttpResponseInit {
  const reply = response(HTTP_STATUS.tooManyRequests, body, origin)
  return { ...reply, headers: { ...reply.headers, 'Retry-After': String(seconds), 'Access-Control-Expose-Headers': 'Retry-After' } }
}

const DEFAULT_MAX_BODY_CHARS = 16_384

export async function readBody(request: HttpRequest, maxLength = DEFAULT_MAX_BODY_CHARS): Promise<Record<string, unknown>> {
  const raw = await readBoundedText(request, { maxChars: maxLength })
  let body: unknown
  try { body = JSON.parse(raw) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid JSON.') }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(HTTP_STATUS.badRequest, 'Expected an object.')
  return body as Record<string, unknown>
}
