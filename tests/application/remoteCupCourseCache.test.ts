import { expect, it, vi } from 'vitest'
import { deferred } from '../fixtures/deferred'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { WEEKLY_CUP_START, weeklyCup } from '@/domain/race/cupLeaderboard'
import { cupCourseRaceRevision, freezeCupCourse, type RemoteCupCourse } from '@/domain/race/remoteCupCourse'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { personalHash } from '@/application/progression/cloudProgressWire'
import { RemoteCupCourseCache } from '@/application/race/remoteCupCourseCache'

const id = `official-event-${'a'.repeat(64)}`
const original = createStarterTrack(asTrackId('private-track'), 1)
const track = freezeCupCourse(original, id)
const config: WeeklyCupConfiguration = { schemaVersion: 1, revision: 'b'.repeat(64), source: 'published',
  snapshot: { ...weeklyCup(WEEKLY_CUP_START), trackIds: [id, 'official-one', 'official-two'] } }

type Download = NonNullable<CloudProgressPort['weeklyCupCourse']>

async function validCourse(): Promise<RemoteCupCourse> {
  const content = JSON.stringify(track)
  return { trackId: id, content, contentDigest: await personalHash(content) }
}

it('keeps race geometry and creator credit but strips private import data and timestamps', () => {
  const creator = { id: 'creator-123', name: 'Test Racer' }
  const frozen = freezeCupCourse({ ...original, creator, signedSource: 'private', signedChallengeSource: 'private reply', shortCode: 'ABC12' }, id)
  expect(frozen).toMatchObject({ id, creator, points: original.points, terrain: original.terrain, trees: original.trees,
    origin: 'seeded', raceRevision: cupCourseRaceRevision(id), createdAt: 0, updatedAt: 0 })
  expect(frozen).not.toHaveProperty('signedSource')
  expect(frozen).not.toHaveProperty('signedChallengeSource')
  expect(frozen).not.toHaveProperty('shortCode')
})

it('downloads and validates once, reuses immutable content and rejects courses outside the manifest', async () => {
  const content = JSON.stringify(track)
  const download = vi.fn(async () => ({ trackId: id, content, contentDigest: await personalHash(content) }))
  const cache = new RemoteCupCourseCache(download)
  const result = await cache.load(config, id)
  expect(result.id).toBe(id)
  expect(result.raceRevision).toBe(track.raceRevision)
  expect(await cache.load(config, id)).toBe(result)
  expect(download).toHaveBeenCalledOnce()
  await expect(cache.load(config, `official-event-${'c'.repeat(64)}`)).rejects.toThrow('not in the published Cup')
  await expect(cache.load({ ...config, source: 'bundled' }, id)).rejects.toThrow('not in the published Cup')
  expect(download).toHaveBeenCalledOnce()
})

it('rejects corrupt downloads without caching them and allows retry', async () => {
  const content = JSON.stringify(track)
  const valid = { trackId: id, content, contentDigest: await personalHash(content) }
  const download = vi.fn(async () => valid)
  download.mockResolvedValueOnce({ ...valid, content: '{}' })
  const cache = new RemoteCupCourseCache(download)
  await expect(cache.load(config, id)).rejects.toThrow('integrity check failed')
  await expect(cache.load(config, id)).resolves.toMatchObject({ id })
  expect(download).toHaveBeenCalledTimes(2)
})

it('shares one download for the same scope while allowing one caller to abort independently', async () => {
  const pending = deferred<RemoteCupCourse>()
  const download = vi.fn<Download>().mockReturnValue(pending.promise)
  const cache = new RemoteCupCourseCache(download)
  const cancelledCaller = new AbortController()
  const aborted = cache.load(config, id, cancelledCaller.signal)
  const waiting = cache.load(config, id)

  cancelledCaller.abort()
  await expect(aborted).rejects.toBe(cancelledCaller.signal.reason)
  expect(download).toHaveBeenCalledOnce()
  expect(download.mock.calls[0]?.[3]?.aborted).toBe(false)

  pending.resolve(await validCourse())
  await expect(waiting).resolves.toMatchObject({ id })
  expect(download).toHaveBeenCalledOnce()
})

it('cancels transport after the last caller aborts and lets a replacement own the in-flight slot', async () => {
  const first = deferred<RemoteCupCourse>()
  const replacement = deferred<RemoteCupCourse>()
  const download = vi.fn<Download>().mockReturnValueOnce(first.promise).mockReturnValueOnce(replacement.promise)
  const cache = new RemoteCupCourseCache(download)
  const controller = new AbortController()
  const abandoned = cache.load(config, id, controller.signal)
  const transportSignal = download.mock.calls[0]?.[3]
  controller.abort()
  const next = cache.load(config, id)
  await expect(abandoned).rejects.toBe(controller.signal.reason)
  expect(transportSignal?.aborted).toBe(true)

  expect(download).toHaveBeenCalledTimes(2)
  first.resolve(await validCourse())
  await Promise.allSettled([first.promise])
  const joinedReplacement = cache.load(config, id)
  expect(download).toHaveBeenCalledTimes(2)

  replacement.resolve(await validCourse())
  const [nextTrack, joinedTrack] = await Promise.all([next, joinedReplacement])
  expect(joinedTrack).toBe(nextTrack)
  expect(await cache.load(config, id)).toBe(nextTrack)
  expect(download).toHaveBeenCalledTimes(2)
})

it('shares a failed download with current callers and retries on the next load', async () => {
  const download = vi.fn<Download>().mockRejectedValueOnce(new Error('network unavailable')).mockResolvedValueOnce(await validCourse())
  const cache = new RemoteCupCourseCache(download)
  const first = cache.load(config, id)
  const second = cache.load(config, id)
  expect(download).toHaveBeenCalledOnce()
  await expect(first).rejects.toThrow('network unavailable')
  await expect(second).rejects.toThrow('network unavailable')
  await expect(cache.load(config, id)).resolves.toMatchObject({ id })
  expect(download).toHaveBeenCalledTimes(2)
})

it('isolates pending and completed downloads across manifest revisions', async () => {
  const download = vi.fn<Download>().mockResolvedValue(await validCourse())
  const cache = new RemoteCupCourseCache(download)
  const revised = { ...config, revision: 'd'.repeat(64) }
  const [current, next] = await Promise.all([cache.load(config, id), cache.load(revised, id)])
  expect(current).not.toBe(next)
  expect(await cache.load(config, id)).toBe(current)
  expect(await cache.load(revised, id)).toBe(next)
  expect(download.mock.calls.map(call => call[1])).toEqual([config.revision, revised.revision])
})
