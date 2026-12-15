import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { WEEKLY_CUP_START, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { gameUser } from '../../src/auth/auth.js'
import { readCupManifest } from '../../src/cups/weeklyCupManifestStore.js'
import { readRemoteCupCourse } from '../../src/cups/weeklyCupCourseStore.js'
import { weeklyCupCourseHandler } from '../../src/cups/weeklyCupCourseRoutes.js'
import { HttpError } from '../../src/http/http.js'

vi.mock('../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'test' }) }))
vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
vi.mock('../../src/cups/weeklyCupCourseStore.js', () => ({ readRemoteCupCourse: vi.fn() }))

const week = WEEKLY_CUP_START + 14
const revision = 'a'.repeat(64)
const trackId = `official-event-${'b'.repeat(64)}`
const manifest = { id: 'manifest' as const, userId: `weekly-cup:${week}`, kind: 'weekly-cup-manifest' as const,
  schemaVersion: 1 as const, ttl: -1 as const, admission: 'open' as const, _etag: '1',
  revision, snapshot: { ...weeklyCup(week), trackIds: [trackId, 'official-one', 'official-two'] } }
const course = { trackId, content: '{}', contentDigest: 'c'.repeat(64) }
const context = { error: vi.fn() } as unknown as InvocationContext
function request(patch: Record<string, string> = {}) {
  return { method: 'GET', headers: new Headers(), query: new URLSearchParams({ week: String(week), revision, trackId, ...patch }) } as unknown as HttpRequest
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(manifest.snapshot.startsAt)
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(gameUser).mockResolvedValue('111')
  vi.mocked(readCupManifest).mockResolvedValue(manifest)
  vi.mocked(readRemoteCupCourse).mockResolvedValue(course)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.resetAllMocks() })

it('returns only a course belonging to the selected published manifest revision', async () => {
  expect(await weeklyCupCourseHandler(request(), context)).toMatchObject({ status: 200, jsonBody: course })
  vi.mocked(readRemoteCupCourse).mockClear()
  for (const patch of [{ revision: 'd'.repeat(64) }, { trackId: `official-event-${'e'.repeat(64)}` }]) {
    expect((await weeklyCupCourseHandler(request(patch), context)).status).toBe(404)
  }
  vi.mocked(readCupManifest).mockResolvedValueOnce(undefined)
  expect((await weeklyCupCourseHandler(request(), context)).status).toBe(404)
  expect(readRemoteCupCourse).not.toHaveBeenCalled()
})

it('does not disclose future or unauthenticated courses', async () => {
  expect((await weeklyCupCourseHandler(request({ week: String(week + 7) }), context)).status).toBe(400)
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(401, 'Sign in.'))
  expect((await weeklyCupCourseHandler(request(), context)).status).toBe(401)
  expect(readCupManifest).not.toHaveBeenCalled()
})

it('reports an incomplete published manifest as a server error', async () => {
  vi.mocked(readRemoteCupCourse).mockResolvedValueOnce(undefined)
  expect((await weeklyCupCourseHandler(request(), context)).status).toBe(503)
})
