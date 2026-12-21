import { expect, it, vi } from 'vitest'
import { seasonAccess } from '../../src/progression/seasonAccess.js'
import { seasonAt } from '../../src/admin/seasons/registry.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'

vi.mock('../../src/admin/seasons/registry.js', () => ({ seasonAt: vi.fn() }))
vi.mock('../../src/progression/rehearsalOwner.js', () => ({ ownerSeasonAccess: async () => ({}) }))
const config = {} as ApiConfig
it('keeps guests off the season registry and attaches the active release to registered snapshots only', async () => {
  const now = winterSeason.endsAt
  const account = { kind: 'registered' as const, userId: '123' }
  await expect(seasonAccess(config, { ...account, kind: 'guest' }, now)).resolves.toEqual({})
  expect(seasonAt).not.toHaveBeenCalled()
  await expect(seasonAccess(config, account, now)).resolves.toEqual({})
  const season = { ...winterSeason, id: 'b2b96da2-11f5-47ec-9d49-a875eb923937', title: 'Night run' }
  vi.mocked(seasonAt).mockResolvedValueOnce(season)
  await expect(seasonAccess(config, account, now)).resolves.toEqual({ currentSeason: season })
  expect(seasonAt).toHaveBeenCalledWith(config, now)
})
