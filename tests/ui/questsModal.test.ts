import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { advanceQuests, claimQuestReward, newQuestLedger } from '@/domain/progression/quests'
import { weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { FORGE_PASS } from '@/domain/progression/forgePass'
import { newSeason } from '@/domain/progression/seasonDefinition'
import { createQuestsModal } from '@/ui/modals/questsModal'
import { CLAIM_GRACE_MS, eventEndsAt, type LiveEventProgress } from '@/domain/progression/liveChallenge'

it('shows progress and only makes completed unclaimed spray cans redeemable', () => {
  const now = Date.UTC(2026, 10, 23)
  const ledger = advanceQuests(newQuestLedger(now), now, { kind: 'build', trackId: 'new-track' })
  const close = vi.fn(), claim = vi.fn()
  const modal = createQuestsModal({ ledger, error: null }, close, claim)
  expect(modal.textContent).not.toContain('PAINT WALLET')
  expect(modal.querySelector('.paint-collection')?.closest('.quest-view')?.hasAttribute('hidden')).toBe(true)
  expect(modal.querySelectorAll('.quest-progress')).toHaveLength(14)
  expect(modal.querySelectorAll('svg.quest-kind-icon[aria-hidden="true"]')).toHaveLength(16)
  expect(modal.querySelectorAll('button[data-reward-state="ready"]')).toHaveLength(1)
  expect(modal.querySelector('[data-action="claim-weekly-build"]')).toBeNull()
  modal.querySelector<HTMLButtonElement>('[data-action="claim-daily-build"]')?.click()
  expect(claim).toHaveBeenCalledWith({ period: 'daily', periodId: ledger.daily.id, reward: 'build' })
  const redeemed = claimQuestReward(ledger, now, { period: 'daily', periodId: ledger.daily.id, reward: 'build' })
  const updated = createQuestsModal({ ledger: redeemed, error: null }, close, claim)
  expect(updated.textContent).not.toContain('10 spray paint cans')
  expect(updated.querySelectorAll('.paint-collection-progress')).toHaveLength(16)
  expect(updated.querySelector('[data-action="claim-daily-build"]')).toBeNull()
  expect(updated.querySelector('[data-reward-state="redeemed"]')).not.toBeNull()
  updated.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
  expect(close).toHaveBeenCalledOnce()
})

it('shows an earned quest as a completed reward with its progress retained', () => {
  const now = Date.UTC(2026, 10, 23)
  const progressed = advanceQuests(newQuestLedger(now), now, { kind: 'build', trackId: 'finished-track' })
  const ledger = claimQuestReward(progressed, now, { period: 'daily', periodId: progressed.daily.id, reward: 'build' })
  const modal = createQuestsModal({ ledger, error: null }, vi.fn(), vi.fn())
  const row = modal.querySelector('[data-reward-state="redeemed"]')?.closest('.quest-row')
  expect(row?.querySelector('.reward-status')?.getAttribute('data-reward-state')).toBe('earned')
  expect(row?.querySelector('.reward-progress-count')?.textContent).toBe('1/1')
  expect(row?.textContent).toContain('Redeemed')
})

it('switches periods and opens the separate paint collection without losing the selected period', () => {
  const now = Date.UTC(2026, 10, 23)
  let ledger = newQuestLedger(now)
  for (const trackId of ['a', 'b', 'c']) ledger = advanceQuests(ledger, now, { kind: 'build', trackId })
  ledger = claimQuestReward(ledger, now, { period: 'daily', periodId: ledger.daily.id, reward: 'build' })
  const modal = createQuestsModal({ ledger, error: null }, vi.fn(), vi.fn())
  const daily = modal.querySelector<HTMLButtonElement>('[data-action="quest-period-daily"]')
  const weekly = modal.querySelector<HTMLButtonElement>('[data-action="quest-period-weekly"]')
  expect(weekly?.getAttribute('aria-pressed')).toBe('true')
  expect(modal.querySelector('.quest-ready-amount')?.textContent).toBe('+25 cans ready')
  daily?.click()
  expect(daily?.getAttribute('aria-pressed')).toBe('true')
  expect(modal.querySelectorAll('.quest-period:not([hidden])')).toHaveLength(1)
  expect(modal.querySelector('.quest-period:not([hidden])')?.textContent).toContain('Daily quests')
})

it('opens the collection separately and claims all current daily and weekly rewards with period IDs', () => {
  const now = Date.UTC(2026, 10, 23)
  let ledger = newQuestLedger(now)
  for (const trackId of ['a', 'b', 'c']) ledger = advanceQuests(ledger, now, { kind: 'build', trackId })
  const claimAll = vi.fn()
  const modal = createQuestsModal({ ledger, error: null }, vi.fn(), vi.fn(), { selected: 'daily', select: undefined, claimAll })
  const click = (action: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
  click('quest-paint-collection')
  expect(modal.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Paint collection')
  expect(modal.querySelector('.quest-periods')?.closest('.quest-view')?.hasAttribute('hidden')).toBe(true)
  expect(modal.querySelector('[data-paint-color="green"]')?.textContent).toContain('0/30')
  click('quest-collection-back')
  expect(modal.querySelector('[data-action="quest-period-daily"]')?.getAttribute('aria-pressed')).toBe('true')
  click('claim-all-quests')
  expect(claimAll).toHaveBeenCalledWith([
    { period: 'daily', periodId: ledger.daily.id, reward: 'build' },
    { period: 'weekly', periodId: ledger.weekly.id, reward: 'build' },
  ], 'daily')
})


it('shows cloud reward availability without enabling claims while inventory is syncing', () => {
  const now = Date.UTC(2026, 10, 23)
  const ledger = advanceQuests(newQuestLedger(now), now, { kind: 'build', trackId: 'verified' })
  const claim = vi.fn()
  const modal = createQuestsModal({ ledger, error: null, source: 'cloud', readOnly: true }, vi.fn(), claim)
  expect(modal.textContent).toContain('Syncing account progress')
  const control = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="claim-daily-build"]'))
  expect(control.disabled).toBe(true)
  control.click()
  expect(claim).not.toHaveBeenCalled()
})

it('shows failed cloud sync with a direct account reconnect action', () => {
  const reconnect = vi.fn()
  const modal = createQuestsModal({ ledger: newQuestLedger(Date.UTC(2026, 10, 23)), error: 'Account needs reconnect.', source: 'cloud', readOnly: true, unavailable: true }, vi.fn(), vi.fn(), { selected: undefined, select: undefined, claimAll: undefined, reconnect })
  expect(modal.querySelector('[role="alert"]')?.textContent).toContain('Quest sync unavailable')
  modal.querySelector<HTMLButtonElement>('[data-action="quest-reconnect"]')?.click()
  expect(reconnect).toHaveBeenCalledOnce()
})

it('shows the same featured car in quests and grouped paint inventory', () => {
  const ledger = newQuestLedger(Date.UTC(2026, 10, 30))
  const modal = createQuestsModal({ ledger, error: null }, vi.fn(), vi.fn())
  expect(modal.textContent).toContain('Blue paint boost')
  expect(modal.textContent).toContain('Weekly rewards: Blue paints only')
  const group = modal.querySelector('[data-paint-car="blue"]')
  expect(group?.textContent).toContain('Featured this week')
  const sections = Array.from(modal.querySelectorAll<HTMLElement>('[data-paint-car]'))
  expect(sections.map(section => section.getAttribute('aria-label')))
    .toEqual(['Sport coupe', 'Muscle car', 'Rally hatch', 'Pickup'])
  for (const section of sections) {
    expect(section.querySelector('.paint-collection-car-name')?.textContent).toBe(section.getAttribute('aria-label'))
    expect(section.querySelector('img.paint-collection-car-art')?.getAttribute('src')).toBeTruthy()
    expect(section.querySelectorAll('[data-paint-rarity]')).toHaveLength(4)
  }
  expect(modal.querySelectorAll('.paint-collection-featured')).toHaveLength(1)
  expect(group?.querySelector('.paint-collection-featured')?.textContent).toContain('Featured this week')
  expect(Array.from(group?.querySelectorAll('[data-paint-rarity]') ?? []).map(item => item.getAttribute('data-paint-rarity')))
    .toEqual(['Common', 'Uncommon', 'Rare', 'Super rare'])
  expect(group?.querySelector('[data-paint-rarity="Super rare"]')?.textContent).toContain('3%')
  expect(modal.querySelector('[data-paint-car="red"] [data-paint-rarity="Super rare"]')?.textContent).toContain('1%')
  expect(modal.querySelector('.quest-weekly-feature')?.textContent).toContain('Daily · all cars')
  expect(modal.querySelector('.quest-featured-car')?.getAttribute('alt')).toContain('Blue car')
})

it('puts an outstanding five of seven completion bonus before the quest rows', () => {
  const now = Date.UTC(2026, 10, 23)
  let ledger = advanceQuests(newQuestLedger(now), now, { kind: 'build', trackId: 'bonus-track' })
  for (let race = 0; race < 3; race++) ledger = advanceQuests(ledger, now, { kind: 'race', activities: ['finish', 'win', 'multiplayer', 'ghost'] })
  const modal = createQuestsModal({ ledger, error: null }, vi.fn(), vi.fn(), { selected: 'daily' })
  const daily = modal.querySelector('.quest-period:not([hidden])')
  const bonus = daily?.querySelector('.quest-bonus--ready')
  const firstQuest = daily?.querySelector('.quest-row:not(.quest-bonus)')
  expect(daily?.querySelector('.quest-period-count')?.textContent).toBe('5/7')
  expect(bonus?.textContent).toContain('5/7 complete · redeem your bonus')
  expect(Boolean(bonus && firstQuest && (bonus.compareDocumentPosition(firstQuest) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true)
})

it('shows live event progress and enables claiming only completed unclaimed rewards', () => {
  const now = Date.UTC(2026, 11, 1, 12)
  vi.useFakeTimers()
  vi.setSystemTime(now)
  try {
    const liveEvent = {
      id: 'weekend-sprint',
      title: 'Weekend Sprint',
      startsAt: now - 60_000,
      challenge: { objective: 'win' as const, car: null, target: 3, durationHours: 24, rewardColor: 'gold' as const, rewardCount: 2 },
      count: 2,
      claimed: false,
    }
    const completed = { ...liveEvent, count: 3 }
    const claimed = { ...completed, claimed: true }
    const claimEvent = vi.fn()
    const modal = createQuestsModal({
      ledger: newQuestLedger(now), error: null, liveEvents: [liveEvent, completed, claimed],
      liveEventRedemption: { eventId: 'weekend-sprint', color: 'gold', count: 1 },
    }, vi.fn(), vi.fn(), { selected: undefined, select: undefined, claimAll: undefined, reconnect: undefined, onClaimEvent: claimEvent })
    expect(modal.querySelectorAll('.live-event-row')).toHaveLength(3)
    expect(modal.querySelector('[data-event-id="weekend-sprint"]')?.textContent).toContain('Win 3 races')
    expect(modal.querySelector('[data-event-id="weekend-sprint"]')?.textContent).toContain('2/3 complete')
    expect(modal.querySelector('[data-event-id="weekend-sprint"]')?.textContent).toContain('Red · Super rare · Gold paint')
    expect(modal.querySelectorAll('[data-action^="claim-live-event-"]')).toHaveLength(1)
    modal.querySelector<HTMLButtonElement>('[data-action="claim-live-event-weekend-sprint"]')?.click()
    expect(claimEvent).toHaveBeenCalledExactlyOnceWith('weekend-sprint')
    expect(modal.querySelectorAll('.live-event-status')[1]?.textContent).toBe('Reward ready to claim')
    expect(modal.querySelectorAll('.live-event-status')[2]?.textContent).toBe('Reward claimed')
    expect(modal.querySelector('.live-event-redemption')?.textContent).toBe('Reward received · +1 Gold paint can')
    expect(modal.querySelector('.live-event-redemption')?.getAttribute('role')).toBe('status')
  } finally {
    vi.useRealTimers()
  }
})

it('shows event loading and event service errors accessibly', () => {
  const ledger = newQuestLedger(Date.UTC(2026, 11, 1))
  const loading = createQuestsModal({ ledger, error: null, eventsLoading: true }, vi.fn(), vi.fn())
  expect(loading.querySelector('.quest-live-events-status')?.getAttribute('role')).toBe('status')
  expect(loading.textContent).toContain('Loading live events')
  const failed = createQuestsModal({ ledger, error: null, eventsError: 'Events could not load.' }, vi.fn(), vi.fn())
  expect(failed.querySelector('.quest-live-events-error')?.getAttribute('role')).toBe('alert')
  expect(failed.textContent).toContain('Events could not load.')
})


it('shows the event end separately from the grace period and keeps completed rewards claimable', () => {
  const now = Date.UTC(2026, 11, 1, 12)
  vi.useFakeTimers()
  vi.setSystemTime(now)
  try {
    const pastEvent: LiveEventProgress = {
      id: 'ended-sprint',
      title: 'Ended Sprint',
      startsAt: now - 48 * 60 * 60 * 1000,
      challenge: { objective: 'finish', car: null, target: 2, durationHours: 24, rewardColor: 'red', rewardCount: 1 },
      count: 1,
      claimed: false,
    }
    const endsAt = eventEndsAt(pastEvent)
    const incompleteModal = createQuestsModal({
      ledger: newQuestLedger(now), error: null, liveEvents: [pastEvent],
    }, vi.fn(), vi.fn())
    expect(incompleteModal.querySelector('.live-event-status')?.textContent).toBe('Event ended')
    expect(incompleteModal.querySelector('[data-action^="claim-live-event-"]')).toBeNull()

    vi.setSystemTime(endsAt + CLAIM_GRACE_MS - 60_000)
    const completedModal = createQuestsModal({
      ledger: newQuestLedger(now), error: null, liveEvents: [{ ...pastEvent, count: 2 }],
    }, vi.fn(), vi.fn(), { selected: undefined, select: undefined, claimAll: undefined, reconnect: undefined, onClaimEvent: vi.fn() })
    expect(completedModal.querySelector('.live-event-status')?.textContent).toContain('Reward ready · claim within')
    expect(completedModal.querySelector('[data-action="claim-live-event-ended-sprint"]')).not.toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('shows confirmed remote paint odds instead of the bundled Blue forecast', () => {
  const ledger = newQuestLedger(Date.UTC(2026, 10, 30))
  const modal = createQuestsModal({ ledger, error: null, source: 'cloud', featuredPaintCar: 'green' }, vi.fn(), vi.fn())
  expect(modal.textContent).toContain('Green paint boost')
  expect(modal.querySelector('[data-paint-car="green"] [data-paint-rarity="Super rare"]')?.textContent).toContain('3%')
  expect(modal.querySelector('[data-paint-car="blue"] [data-paint-rarity="Super rare"]')?.textContent).toContain('1%')
  const unavailable = createQuestsModal({ ledger, error: null, source: 'cloud', featuredPaintCar: null }, vi.fn(), vi.fn())
  expect(unavailable.textContent).toContain('Weekly paint boost unavailable')
  expect(unavailable.querySelector('.paint-collection-featured')).toBeNull()
  expect(unavailable.querySelector('.paint-collection-rarity')?.textContent).not.toContain('%')
})

it('shows Cup catch-up only in Weekly and keeps the existing five-quest paint bonus', () => {
  const now = FORGE_PASS.startsAt
  const ledger = newQuestLedger(now)
  const snapshot = { accountKind: 'registered' as const, ledger, error: null }
  const modal = createQuestsModal(snapshot, vi.fn(), vi.fn(), { now })
  const daily = modal.querySelector('.quest-period:not([hidden])')
  expect(daily?.textContent).toContain('any 4 of 7')
  expect(daily?.textContent).not.toContain('Finish a Weekly Cup')
  modal.querySelector<HTMLButtonElement>('[data-action="quest-period-weekly"]')?.click()
  const weekly = modal.querySelector('.quest-period:not([hidden])')
  expect(weekly?.textContent).toContain('Finish a Weekly Cup')
  expect(weekly?.textContent).toContain('Complete any 5 · 0/7')
  expect(weekly?.querySelectorAll('.quest-progress')).toHaveLength(7)
  const guest = createQuestsModal({ ...snapshot, accountKind: 'guest' }, vi.fn(), vi.fn(), { now })
  expect(guest.textContent).not.toContain('Finish a Weekly Cup')
})

it('marks an advanced current Cup as earned and uses the season total after that Cup closes', () => {
  const now = FORGE_PASS.startsAt
  const week = weeklyCupId(now) + 7
  const configuration = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot: weeklyCup(week),
    effectiveWindow: { startsAt: now, endsAt: now + 86_400_000 } } as const
  const snapshot = { accountKind: 'registered' as const, ledger: newQuestLedger(now), error: null, weeklyCup: configuration,
    forgePass: { seasonId: FORGE_PASS.id, days: [], cups: [week], spins: [] } }
  const weekly = (time: number) => createQuestsModal(snapshot, vi.fn(), vi.fn(),
    { selected: 'weekly', now: time })
  expect(weekly(now).textContent).toContain('Earned for this Cup')
  expect(weekly(configuration.effectiveWindow.endsAt).textContent).toContain('1 level earned this season')
})

it('shows the new season objectives and does not promise a second level for a Cup spanning two seasons', () => {
  const now = FORGE_PASS.endsAt
  const cup = weeklyCup(weeklyCupId(now))
  const currentSeason = { ...newSeason('11111111-1111-4111-8111-111111111111'), startsAt: now, endsAt: cup.endsAt }
  const snapshot = { accountKind: 'registered' as const, ledger: newQuestLedger(now), error: null, currentSeason,
    weeklyCup: { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot: cup } as const }
  const current = { season: currentSeason, progress: { seasonId: currentSeason.id, days: [], cups: [cup.week], spins: [] } }
  const render = (progress: Pick<Parameters<typeof createQuestsModal>[0], 'forgePass' | 'seasonPasses'>) =>
    createQuestsModal({ ...snapshot, ...progress }, vi.fn(), vi.fn(), { now })
  const modal = render({ seasonPasses: [current] })
  expect(modal.querySelector('.quest-period:not([hidden])')?.textContent).toContain('any 4 of 7')
  expect(modal.textContent).toContain('Earned for this Cup')
  const archived = render({ forgePass: { ...current.progress, seasonId: FORGE_PASS.id } })
  expect(archived.textContent).toContain('Earned in a previous season')
  const ended = createQuestsModal(snapshot, vi.fn(), vi.fn(), { now: currentSeason.endsAt })
  expect(ended.textContent).not.toContain('Finish a Weekly Cup')
})

it('puts both featured quests first and shows each outstanding Arcade medal and Hunter progress', () => {
  const now = Date.UTC(2027, 0, 1)
  const drift = advanceQuests(newQuestLedger(now), now, { kind: 'drift', car: 'green', improved: true,
    evidence: { clean: true, skill: true, hunterPoints: 3 } })
  const ledger = advanceQuests(drift, now, { kind: 'arcade', evidence: { kind: 'coin-rush', medal: true } })
  const modal = createQuestsModal({ ledger, accountKind: 'registered', error: null }, vi.fn(), vi.fn(), { now, selected: 'weekly' })
  const rows = modal.querySelectorAll('.quest-period:not([hidden]) .quest-row')
  expect(rows[0]?.textContent).toContain('Drift Hunter')
  expect(rows[0]?.textContent).toContain('3/5')
  expect(rows[1]?.textContent).toContain('Arcade Triathlon')
  expect(rows[1]?.textContent).toContain('1/3')
  expect(rows[1]?.textContent).toContain('Coin Rush · ✓ Medal earned')
  expect(rows[1]?.textContent).toContain('Land on the target')
  expect(rows[2]?.textContent).toContain('Build a track')
  expect(modal.textContent).toContain('Daily Drift')
})
