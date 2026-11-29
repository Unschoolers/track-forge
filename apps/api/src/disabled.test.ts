import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { handler } from './index.js'
import { getConfig } from './config.js'
import { gameUser } from './auth.js'
import { readProgress, initializeProgress, changeProgress } from './repository.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('./repository.js', () => ({
  readProgress: vi.fn(), initializeProgress: vi.fn(), changeProgress: vi.fn(),
}))

afterEach(() => vi.unstubAllEnvs())

describe('disabled cloud progression', () => {
  it.each([undefined, 'false', '0', 'TRUE'])('fails closed for flag %s', async flag => {
    vi.stubEnv('TRACKFORGE_ENABLED', flag)
    for (const action of ['inventory', 'initialize', 'claim', 'paint'] as const) {
      for (const method of ['GET', 'POST', 'OPTIONS']) {
        const request = { method } as HttpRequest
        const result = await handler(action)(request, {} as InvocationContext)
        expect(result.status).toBe(404)
        expect(result.jsonBody).toEqual({ error: 'Not found.' })
      }
    }
    for (const dependency of [getConfig, gameUser, readProgress, initializeProgress, changeProgress]) {
      expect(dependency).not.toHaveBeenCalled()
    }
  })
})
