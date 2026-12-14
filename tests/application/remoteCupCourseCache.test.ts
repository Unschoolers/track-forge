import { expect, it, vi } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { WEEKLY_CUP_START, weeklyCup } from '@/domain/race/cupLeaderboard'
import { cupCourseRaceRevision, freezeCupCourse } from '@/domain/race/remoteCupCourse'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { personalHash } from '@/application/progression/cloudProgressWire'
import { RemoteCupCourseCache } from '@/application/race/remoteCupCourseCache'

const id = `official-event-${'a'.repeat(64)}`
const original = createStarterTrack(asTrackId('private-track'), 1)
const track = freezeCupCourse(original, id)
const config: WeeklyCupConfiguration = { schemaVersion: 1, revision: 'b'.repeat(64), source: 'published',
  snapshot: { ...weeklyCup(WEEKLY_CUP_START), trackIds: [id, 'official-one', 'official-two'] } }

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
