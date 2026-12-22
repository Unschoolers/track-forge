import { describe, expect, it } from 'vitest'
import {
  PUSH_NOTIFICATION_ENDING_LEAD_MS, PUSH_NOTIFICATION_START_WINDOW_MS,
} from '../../../../src/domain/notifications/pushNotificationContract.js'
import { winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import type { WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { eventsFromCup, eventsFromSeason } from '../../src/notifications/scheduledGameEvents.js'

const snapshot = weeklyCup(WEEKLY_CUP_START)
const config: WeeklyCupConfiguration = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot }

describe('official scheduled game notification events', () => {
  it('emits the current Cup start once by stable competition identity, with authoritative display text', () => {
    expect(eventsFromCup(config, snapshot.startsAt - 1)).toEqual([])
    const renamed = { ...config, displayTitle: 'Red Fury' }
    const [event] = eventsFromCup(renamed, snapshot.startsAt)
    expect(event).toEqual({
      id: `cup:${snapshot.week}:started`, type: 'cup.started', occurredAt: snapshot.startsAt,
      variables: { name: 'Red Fury', startsAt: new Date(snapshot.startsAt).toISOString(), endsAt: new Date(snapshot.endsAt).toISOString() },
    })
    expect(eventsFromCup(config, snapshot.startsAt + PUSH_NOTIFICATION_START_WINDOW_MS - 1)[0]?.id).toBe(event?.id)
    expect(eventsFromCup(config, snapshot.startsAt + PUSH_NOTIFICATION_START_WINDOW_MS)).toEqual([])
  })

  it('uses the effective rescheduled window, not nominal snapshot dates', () => {
    const effectiveWindow = { startsAt: snapshot.startsAt + 2 * PUSH_NOTIFICATION_START_WINDOW_MS, endsAt: snapshot.endsAt + PUSH_NOTIFICATION_ENDING_LEAD_MS }
    const adjusted = { ...config, effectiveWindow }
    expect(eventsFromCup(adjusted, snapshot.startsAt)).toEqual([])
    const [start] = eventsFromCup(adjusted, effectiveWindow.startsAt)
    expect(start?.id).toBe(eventsFromCup(config, snapshot.startsAt)[0]?.id)
    expect(start?.variables.endsAt).toBe(new Date(effectiveWindow.endsAt).toISOString())
    const due = effectiveWindow.endsAt - PUSH_NOTIFICATION_ENDING_LEAD_MS
    expect(eventsFromCup(adjusted, due - 1)).toEqual([])
    const [reminder] = eventsFromCup(adjusted, due)
    expect(reminder).toMatchObject({ id: `cup:${snapshot.week}:ending`, type: 'cup.ending', occurredAt: due })
    expect(eventsFromCup(adjusted, effectiveWindow.endsAt)).toEqual([])
  })

  it('avoids two simultaneous push events for a short Cup', () => {
    const startsAt = snapshot.startsAt
    const short = { ...config, effectiveWindow: { startsAt, endsAt: startsAt + 2 * PUSH_NOTIFICATION_START_WINDOW_MS } }
    expect(eventsFromCup(short, startsAt).map(event => event.type)).toEqual(['cup.started'])
    expect(eventsFromCup(short, startsAt + PUSH_NOTIFICATION_START_WINDOW_MS).map(event => event.type)).toEqual(['cup.ending'])
    expect(eventsFromCup(short, short.effectiveWindow.endsAt)).toEqual([])
  })

  it('emits an active season start with stable season identity and no stale reminder', () => {
    expect(eventsFromSeason(undefined, winterSeason.startsAt)).toEqual([])
    expect(eventsFromSeason(winterSeason, winterSeason.startsAt - 1)).toEqual([])
    expect(eventsFromSeason(winterSeason, winterSeason.startsAt)).toEqual([{
      id: `season:${winterSeason.id}:started`, type: 'season.started', occurredAt: winterSeason.startsAt,
      variables: { name: winterSeason.title, startsAt: new Date(winterSeason.startsAt).toISOString(), endsAt: new Date(winterSeason.endsAt).toISOString() },
    }])
    expect(eventsFromSeason(winterSeason, winterSeason.startsAt + PUSH_NOTIFICATION_START_WINDOW_MS)).toEqual([])
    expect(eventsFromSeason(winterSeason, winterSeason.endsAt)).toEqual([])
  })
})
