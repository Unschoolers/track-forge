export type PartyMode = 'hide' | 'potato'
const TIME = { short: 30, standard: 60, long: 90, maximum: 120 } as const
export const PARTY_TIMES = [TIME.short, TIME.standard, TIME.long, TIME.maximum] as const
export const HUNT_TIMES = ['auto', ...PARTY_TIMES] as const
export const FUSE_OPTIONS = ['short', 'normal', 'long'] as const
export const FUSE_RANGES = {
  short: { min: 8, max: 13 },
  normal: { min: 14, max: 20 },
  long: { min: 21, max: 30 },
} as const
export const DEFAULT_HIDE_SECONDS = TIME.standard
export const DEFAULT_ROUND_SECONDS = TIME.long
export const DEFAULT_FUSE_RANGE = 'normal'
const HUNT_SECONDS: Readonly<Record<number, number>> = { 2: 60, 3: 75, 4: 90, 5: 105, 6: 105, 7: 120, 8: 120 }

export type PartySeconds = typeof PARTY_TIMES[number]
type HuntSeconds = typeof HUNT_TIMES[number]
type FuseRange = typeof FUSE_OPTIONS[number]
interface PartyTimers {
  readonly hideSeconds?: PartySeconds
  readonly huntSeconds?: HuntSeconds
  readonly roundSeconds?: PartySeconds
  readonly fuseRange?: FuseRange
}
export type PartyTimer = keyof PartyTimers

export interface PartySetup extends PartyTimers {
  readonly mode: PartyMode
  readonly seed: number
  readonly players: number
}

export function defaultPartyTimers(mode: PartyMode) {
  return mode === 'hide'
    ? { hideSeconds: DEFAULT_HIDE_SECONDS, huntSeconds: 'auto' } as const
    : { roundSeconds: DEFAULT_ROUND_SECONDS, fuseRange: DEFAULT_FUSE_RANGE } as const
}

export function huntDuration(party: PartySetup, players = party.players): number {
  const seconds = party.huntSeconds ?? 'auto'
  return seconds === 'auto' ? HUNT_SECONDS[players] ?? DEFAULT_HIDE_SECONDS : seconds
}

export function isPartySeconds(value: unknown): value is PartySeconds {
  return PARTY_TIMES.some(seconds => seconds === value)
}

function isHuntTime(value: unknown): value is HuntSeconds {
  return value === 'auto' || isPartySeconds(value)
}

function isFuseRange(value: unknown): value is FuseRange {
  return FUSE_OPTIONS.some(key => key === value)
}

/** The wire format requires both timers. No hidden defaults on a guest. */
export function validPartyTimers(party: Record<string, unknown>): boolean {
  if (party.mode === 'hide') return isPartySeconds(party.hideSeconds) && isHuntTime(party.huntSeconds)
  return party.mode === 'potato' && isPartySeconds(party.roundSeconds) && isFuseRange(party.fuseRange)
}

export function withPartyTimer(party: PartySetup, key: PartyTimer, value: unknown): PartySetup | undefined {
  if (party.mode === 'hide') {
    if (key === 'hideSeconds' && isPartySeconds(value)) return { ...party, hideSeconds: value }
    if (key === 'huntSeconds' && isHuntTime(value)) return { ...party, huntSeconds: value }
  } else {
    if (key === 'roundSeconds' && isPartySeconds(value)) return { ...party, roundSeconds: value }
    if (key === 'fuseRange' && isFuseRange(value)) return { ...party, fuseRange: value }
  }
  return undefined
}
