import { beforeEach, describe, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import type { WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { activeCupWeek, withEffectiveCupWindow } from '../../src/cups/cupEffectiveSchedule.js'
import { resolveCupConfiguration } from '../../src/cups/weeklyCupResolution.js'
import { seasonAt } from '../../src/admin/seasons/registry.js'
import { publishNotificationEvent } from '../../src/notifications/notificationEvents.js'
import { observeGameSchedule } from '../../src/notifications/gameEventTimer.js'

vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerTimer: vi.fn() }))
vi.mock('../../src/cups/cupEffectiveSchedule.js', () => ({ activeCupWeek: vi.fn(), withEffectiveCupWindow: vi.fn() }))
vi.mock('../../src/cups/weeklyCupResolution.js', () => ({ resolveCupConfiguration: vi.fn() }))
vi.mock('../../src/admin/seasons/registry.js', () => ({ seasonAt: vi.fn() }))
vi.mock('../../src/notifications/notificationEvents.js', () => ({ publishNotificationEvent: vi.fn() }))

const config = { cosmosEndpoint: 'https://cosmos.example/', databaseId: 'trackforge-prod', googleClientId: 'client' }
const now = winterSeason.endsAt
const week = WEEKLY_CUP_START
const cup: WeeklyCupConfiguration = { schemaVersion: 1, source: 'published', revision: 'a'.repeat(64), snapshot: weeklyCup(week) }
const effective = { ...cup, effectiveWindow: { startsAt: now, endsAt: now + 7 * 86_400_000 } }
const season = { ...winterSeason, startsAt: now, endsAt: now + 28 * 86_400_000, id: 'a1b2c3d4-1234-4123-8123-1234567890ab', title: 'Next season' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(activeCupWeek).mockResolvedValue(week)
  vi.mocked(resolveCupConfiguration).mockResolvedValue(cup)
  vi.mocked(withEffectiveCupWindow).mockResolvedValue(effective)
  vi.mocked(seasonAt).mockResolvedValue(season)
  vi.mocked(publishNotificationEvent).mockResolvedValue(undefined)
})

describe('scheduled game event observation', () => {
  it('publishes events from the selected effective Cup and server-published season', async () => {
    await observeGameSchedule(config, now)
    expect(resolveCupConfiguration).toHaveBeenCalledWith(config, week)
    expect(withEffectiveCupWindow).toHaveBeenCalledWith(config, cup)
    expect(seasonAt).toHaveBeenCalledWith(config, now)
    expect(publishNotificationEvent).toHaveBeenCalledWith(config, expect.objectContaining({
      id: `cup:${week}:started`, occurredAt: now, variables: expect.objectContaining({ startsAt: new Date(now).toISOString() }),
    }))
    expect(publishNotificationEvent).toHaveBeenCalledWith(config, expect.objectContaining({
      id: `season:${season.id}:started`, type: 'season.started',
    }))
  })

  it('does not lose a season observation when the Cup source fails', async () => {
    vi.mocked(resolveCupConfiguration).mockRejectedValueOnce(new Error('Schedule unavailable.'))
    await expect(observeGameSchedule(config, now)).rejects.toThrow('Game event observation failed.')
    expect(publishNotificationEvent).toHaveBeenCalledTimes(1)
    expect(publishNotificationEvent).toHaveBeenCalledWith(config, expect.objectContaining({ type: 'season.started' }))
  })

  it('uses the bundled first season only within its real launch window', async () => {
    await observeGameSchedule(config, winterSeason.startsAt)
    expect(seasonAt).not.toHaveBeenCalled()
    expect(publishNotificationEvent).toHaveBeenCalledWith(config, expect.objectContaining({
      id: `season:${winterSeason.id}:started`, occurredAt: winterSeason.startsAt,
    }))
  })
})
