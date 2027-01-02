import {
  DEFAULT_FUSE_RANGE, DEFAULT_HIDE_SECONDS, DEFAULT_ROUND_SECONDS, FUSE_OPTIONS,
  HUNT_TIMES, PARTY_TIMES, huntDuration, type PartySetup,
} from '@/domain/party/timers'
import { fuseCaption } from '../party/partyCopy'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { MAX_RACE_LAPS, stepRaceLaps } from '@/domain/race/raceLaps'
import { WEATHER_IDS, weatherDefinition } from '@/domain/race/weather'
import { button, createUiSurface, element, labelGroup, setupChoice } from '@/ui/dom'

type Snapshot = ReturnType<NearbyRace['snapshot']>

function choices<T extends string | number>(label: string, prefix: string, options: readonly T[], { current, select, caption }: {
  current: T
  select: (value: T) => void
  caption: (value: T) => string
}): HTMLElement {
  const group = labelGroup(element('div', 'nearby-rule'), label)
  group.append(element('h3', 'setup-label', label))
  const row = element('div', 'nearby-rule-options')
  for (const value of options) {
    row.append(setupChoice(caption(value), `nearby-${prefix}-${value}`, () => select(value), value === current))
  }
  group.append(row)
  return group
}

function lapStepper(nearby: NearbyRace, laps: number, cup: boolean): HTMLElement {
  const row = labelGroup(element('div', 'nearby-rule-laps'), cup ? 'Cup laps' : 'Race laps')
  const step = (delta: -1 | 1) => {
    const less = delta === -1
    const control = button(less ? '−' : '+', `nearby-laps-${less ? 'decrease' : 'increase'}`,
      () => nearby.setLaps(stepRaceLaps(laps, delta)), 'setup-choice setup-lap-step')
    control.setAttribute('aria-label', less ? 'Fewer laps' : 'More laps')
    control.disabled = less ? laps <= 1 : laps >= MAX_RACE_LAPS
    return control
  }
  const value = element('output', 'setup-lap-value', String(laps))
  value.setAttribute('aria-label', laps === 1 ? '1 lap' : `${laps} laps`)
  value.setAttribute('aria-live', 'polite')
  row.append(element('h3', 'setup-label', cup ? 'Cup laps' : 'Laps'), step(-1), value, step(1))
  return row
}

export function createPartyTimeSettings(nearby: NearbyRace, party: PartySetup, players: number): HTMLElement {
  const settings = createUiSurface('section', 'nearby-rules nearby-party-times', 'dense')
  settings.setAttribute('aria-label', 'Round timers')
  const hide = party.mode === 'hide'
  settings.append(choices(hide ? 'Paint & hide' : 'Round length', hide ? 'hide-time' : 'round-time', PARTY_TIMES, {
    current: hide ? party.hideSeconds ?? DEFAULT_HIDE_SECONDS : party.roundSeconds ?? DEFAULT_ROUND_SECONDS,
    select: seconds => nearby.setPartyTimer(hide ? 'hideSeconds' : 'roundSeconds', seconds),
    caption: seconds => `${seconds}s`,
  }))
  if (hide) {
    const current = party.huntSeconds ?? 'auto'
    const label = current === 'auto' ? `Seeking time · ${huntDuration(party, players)}s` : 'Seeking time'
    settings.append(choices(label, 'hunt-time', HUNT_TIMES, {
      current, select: value => nearby.setPartyTimer('huntSeconds', value),
      caption: value => value === 'auto' ? 'Auto' : `${value}s`,
    }))
  } else {
    settings.append(choices('Fuse length', 'fuse', FUSE_OPTIONS, {
      current: party.fuseRange ?? DEFAULT_FUSE_RANGE,
      select: value => nearby.setPartyTimer('fuseRange', value),
      caption: fuseCaption,
    }))
  }
  return settings
}

export function createNearbyRaceSettings(nearby: NearbyRace, snapshot: Snapshot): HTMLElement {
  const settings = createUiSurface('section', 'nearby-rules', 'dense')
  settings.setAttribute('aria-label', 'Host race settings')
  if (snapshot.configurableLaps != null) settings.append(lapStepper(nearby, snapshot.configurableLaps, !!snapshot.cup))
  settings.append(
    choices(snapshot.cup ? 'CUP LIGHTING' : 'RACE LIGHTING', 'lighting', ['day', 'night'] as const,
      { current: snapshot.lighting ?? 'day', select: value => nearby.setLighting(value), caption: value => value.toUpperCase() }),
    choices('Weather', 'weather', WEATHER_IDS, { current: snapshot.weather,
      select: value => nearby.setWeather(value), caption: value => weatherDefinition(value).label }),
    choices('Cars', 'cars', ['free', 'host'] as const, { current: snapshot.hostCar ? 'host' : 'free',
      select: value => nearby.setMatchHostCar(value === 'host'), caption: value => value === 'host' ? 'Host car & paint' : 'Free choice' }),
  )
  return settings
}
