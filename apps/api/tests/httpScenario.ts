import type { HttpRequestInit } from '@azure/functions'
import { vi } from 'vitest'

// Route tests can mock Azure registration while still exercising real request parsing.
const { HttpRequest, InvocationContext } = await vi.importActual<typeof import('@azure/functions')>('@azure/functions')

interface TestRequestOptions extends Pick<HttpRequestInit, 'headers' | 'params' | 'url'> {
  query?: string | Record<string, string>
  json?: unknown
  rawBody?: string
}

export function testRequest(method: string, options: TestRequestOptions = {}) {
  const url = new URL(options.url ?? 'https://example.test/api/trackforge')
  if (options.query !== undefined) url.search = new URLSearchParams(options.query).toString()
  const content = method === 'GET' || method === 'HEAD' ? undefined : options.rawBody ?? JSON.stringify(options.json)
  return new HttpRequest({
    method,
    url: url.href,
    headers: options.headers,
    params: options.params,
    body: content === undefined ? undefined : { bytes: new TextEncoder().encode(content) },
  })
}

export function testContext() {
  const context = new InvocationContext()
  return Object.assign(context, {
    error: vi.fn<typeof context.error>(),
    warn: vi.fn<typeof context.warn>(),
    log: vi.fn<typeof context.log>(),
  })
}
