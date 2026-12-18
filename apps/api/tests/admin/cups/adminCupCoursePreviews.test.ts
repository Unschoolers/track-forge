import { beforeEach, expect, it, vi } from 'vitest'
import { WEEKLY_CUP_START } from '../../../../../src/domain/race/cupLeaderboard.js'
import { adminCupCoursePreviews } from '../../../src/admin/cups/adminCupCoursePreviews.js'
import { activeCupWeek } from '../../../src/cups/cupEffectiveSchedule.js'
import { readCupManifest } from '../../../src/cups/weeklyCupManifestStore.js'
import { readRemoteCupCourse } from '../../../src/cups/weeklyCupCourseStore.js'
import { previewFrozenCupCourse } from '../../../src/tracks/publicationValidation.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'

vi.mock('../../../src/cups/cupEffectiveSchedule.js', () => ({ activeCupWeek: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupCourseStore.js', () => ({ readRemoteCupCourse: vi.fn() }))
vi.mock('../../../src/tracks/publicationValidation.js', () => ({ previewFrozenCupCourse: vi.fn() }))

const config = {} as ApiConfig
const week = WEEKLY_CUP_START
const revision = 'a'.repeat(64)
const id = `official-event-${'b'.repeat(64)}`
const preview = { points: [{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 50, y: 0 }], closed: true, environmentId: 'grass' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(activeCupWeek).mockResolvedValue(week)
})

it('returns bounded metadata for selected custom courses only', async () => {
  vi.mocked(readCupManifest).mockResolvedValue({ revision, snapshot: { trackIds: ['official-harbor-grid', id] } } as never)
  vi.mocked(readRemoteCupCourse).mockResolvedValue({ trackId: id, content: 'private bytes', contentDigest: revision })
  vi.mocked(previewFrozenCupCourse).mockResolvedValue({ name: 'Custom', preview } as never)
  expect(await adminCupCoursePreviews(config, { week, revision }, 0)).toEqual({ items: [{ id, name: 'Custom', preview }] })
  expect(readRemoteCupCourse).toHaveBeenCalledTimes(1)
  expect(readRemoteCupCourse).toHaveBeenCalledWith(config, id)
})

it('rejects stale manifests and out of horizon weeks before reading courses', async () => {
  vi.mocked(readCupManifest).mockResolvedValue({ revision: 'c'.repeat(64) } as never)
  await expect(adminCupCoursePreviews(config, { week, revision }, 0)).rejects.toMatchObject({ status: 409 })
  await expect(adminCupCoursePreviews(config, { week: week + 56, revision }, 0)).rejects.toMatchObject({ status: 400 })
  await expect(adminCupCoursePreviews(config, { week: week - 7, revision }, 0)).rejects.toMatchObject({ status: 400 })
  expect(readRemoteCupCourse).not.toHaveBeenCalled()
})

it('fails closed for invalid input and missing stored courses', async () => {
  await expect(adminCupCoursePreviews(config, { week: 'invalid', revision }, 0)).rejects.toMatchObject({ status: 400 })
  expect(activeCupWeek).not.toHaveBeenCalled()
  vi.mocked(readCupManifest).mockResolvedValue({ revision, snapshot: { trackIds: [id] } } as never)
  await expect(adminCupCoursePreviews(config, { week, revision }, 0)).rejects.toThrow('missing')
  expect(previewFrozenCupCourse).not.toHaveBeenCalled()
})
