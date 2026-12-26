import type { AppSnapshot } from '@/application/appState'
import type { CloudAccount } from '@/application/progression/cloudProgressWire'
import type { CareerRaceDiagnostic, CareerRaceDiagnostics } from '@/application/progression/driverRaceJournal'
import { CAR_SPECS } from '@/domain/config'
import { isCarId, type Track } from '@/domain/model'
import type { PlayerDialogueFact, PlayerDialogueMemory } from '@/domain/dialogue/playerMemory'
import { forgeLevel } from '@/domain/progression/forgePass'
import { completedQuests, periodIds } from '@/domain/progression/quests'
import { driverLevel } from '@/domain/progression/driverXp'
import { decodeRacerCardAwards, type RacerCardAward } from '@/domain/progression/racerCards'
import { weeklyCup } from '@/domain/race/cupLeaderboard'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { beatsGhost } from '@/domain/track/creatorGhostChallenge'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'

const MAX_MEMORY_LENGTH = 500
const MAX_NAME_LENGTH = 80
const DAY_MS = 86_400_000
const RECENT_RACE_DAYS = 14
const RECENT_RACE_MS = RECENT_RACE_DAYS * DAY_MS
const FINISH_DECIMAL_PLACES = 2

type CupFact = Extract<PlayerDialogueFact, { kind: 'cup' }>
type RaceFact = Extract<PlayerDialogueFact, { kind: 'race' }>
type CareerFact = Extract<PlayerDialogueFact, { kind: 'career' }>
type MemoryState = Pick<AppSnapshot, 'tracks' | 'career' | 'preferences'>

const RACE_SENTENCE: Record<RaceFact['outcome'], string> = {
  'won-ghost': 'Beat a ghost',
  'lost-ghost': 'Lost to a ghost',
  finished: 'Finished a race',
  water: 'Ended a race in the water',
  abandoned: 'Abandoned a race',
}

function boundedText(text: string, limit: number): string {
  if (text.length <= limit) return text
  let prefix = ''
  for (const character of text) {
    if (prefix.length + character.length > limit) break
    prefix += character
  }
  return prefix.trimEnd()
}

function safeName(name: string): string {
  // Normalize compatibility characters before removing prompt and Markdown delimiters.
  const plain = name.normalize('NFKC').replace(/[^\p{L}\p{M}\p{N} '’-]+/gu, ' ').replace(/ +/g, ' ').trim()
  const bounded = boundedText(plain, MAX_NAME_LENGTH)
  return /[\p{L}\p{N}]/u.test(bounded) ? bounded : ''
}

function latestSettledCup(cards: readonly RacerCardAward[] | undefined): CupFact | undefined {
  let latest: CupFact | undefined
  for (const card of cards ?? []) {
    if (latest && card.week <= latest.week) continue
    const valid = decodeRacerCardAwards([card])?.[0]
    if (valid) latest = { kind: 'cup', rank: valid.rank, entrants: valid.entrants, week: valid.week }
  }
  return latest
}

function trackNamesForCourses(tracks: readonly Track[], courses: ReadonlySet<string>): Map<string, string> {
  const names = new Map<string, string>()
  for (const track of [...tracks, ...OFFICIAL_COURSES.map(course => course.track)]) {
    const course = courseIdentity(track)
    if (!courses.has(course)) continue
    const name = safeName(track.name)
    const existing = names.get(course)
    // A course identity can match multiple copies. Skip conflicting names.
    names.set(course, existing === undefined || existing === name ? name : '')
  }
  return names
}

function raceFact(track: string, race: CareerRaceDiagnostic): RaceFact | undefined {
  const { outcome, playerTime, ghostTime, mode } = race
  if (outcome === 'water' || outcome === 'abandoned') return { kind: 'race', track, outcome }
  if (outcome !== 'finished' || playerTime === null || !Number.isFinite(playerTime) || playerTime <= 0) return undefined
  return { kind: 'race', track, seconds: playerTime, outcome: ghostResult(mode, playerTime, ghostTime) }
}

function ghostResult(mode: CareerRaceDiagnostic['mode'], time: number, ghost: number | null): RaceFact['outcome'] {
  if (mode !== 'ghost' || ghost === null || !Number.isFinite(ghost) || ghost <= 0) return 'finished'
  if (beatsGhost(time, ghost)) return 'won-ghost'
  return beatsGhost(ghost, time) ? 'lost-ghost' : 'finished'
}

function recentNamedRace(diagnostics: CareerRaceDiagnostics | null, tracks: readonly Track[], now: number) {
  const recent = diagnostics?.recent.filter(({ at }) =>
    Number.isSafeInteger(at) && at >= now - RECENT_RACE_MS && at <= now)
  if (!recent?.length) return undefined
  const names = trackNamesForCourses(tracks, new Set(recent.map(({ course }) => course)))
  for (const entry of recent.sort((a, b) => b.at - a.at)) {
    const track = names.get(entry.course)
    const fact = track ? raceFact(track, entry) : undefined
    if (fact) return { at: entry.at, fact }
  }
}

function shouldLeadWithRace(at: number, cup: CupFact | undefined, now: number): boolean {
  // The nominal close is an upper bound even when the effective Cup closes early.
  return !cup || at >= now - DAY_MS || at >= weeklyCup(cup.week).endsAt
}

function careerFact(account: CloudAccount, career: MemoryState['career']): CareerFact | undefined {
  const ownerProgress = career?.owner === account.userId ? career.progress : undefined
  const xp = (account.progress?.driverProgress ?? ownerProgress)?.totalXp
  return typeof xp === 'number' && Number.isSafeInteger(xp) && xp >= 0
    ? { kind: 'career', level: driverLevel(xp).level } : undefined
}

function seasonLine(account: CloudAccount, now: number): string | undefined {
  const season = account.currentSeason
  if (!season || !(now >= season.startsAt && now < season.endsAt)) return undefined
  const name = safeName(season.title)
  const pass = account.progress?.seasonPasses?.find(item => item.season.id === season.id)?.progress ??
    account.progress?.forgePass
  const level = pass?.seasonId === season.id ? ` Pass level ${forgeLevel(pass)}.` : ''
  return name ? `Current season ${name}.${level}` : undefined
}

function dailyLine(account: CloudAccount, now: number) {
  const daily = account.progress?.ledger.daily
  return daily?.id === periodIds(now).daily ? `Daily quests completed: ${completedQuests(daily, 'daily')}.` : undefined
}

function raceLine({ track, outcome, seconds }: RaceFact): string {
  const time = seconds === undefined ? '' : ` in ${seconds.toFixed(FINISH_DECIMAL_PLACES)} seconds`
  return `${RACE_SENTENCE[outcome]} on ${track}${time}.`
}

function section(title: string, rows: readonly (string | undefined)[]): string {
  const lines = rows.flatMap(row => row ? [`- ${row}`] : [])
  return lines.length ? [`## ${title}`, ...lines].join('\n') : ''
}

function focusedFact(cup: CupFact | undefined, race: ReturnType<typeof recentNamedRace>,
  career: CareerFact | undefined, now: number): PlayerDialogueFact | undefined {
  if (race && shouldLeadWithRace(race.at, cup, now)) return { ...race.fact, at: race.at }
  if (!cup) return career
  const end = weeklyCup(cup.week).endsAt
  return end <= now ? { ...cup, at: end } : cup
}

function currentSection(account: CloudAccount, state: MemoryState, career: CareerFact | undefined, now: number) {
  const car = state.preferences.car
  return section('Now', [
    career && `Career level ${career.level}.`,
    seasonLine(account, now),
    dailyLine(account, now),
    isCarId(car) ? `Selected car ${CAR_SPECS[car].name}.` : undefined,
  ])
}

/** Project current account facts. Diagnostics must be read for the same account as this snapshot. */
export function playerDialogueMemory(
  account: CloudAccount, state: MemoryState, diagnostics: CareerRaceDiagnostics | null,
): PlayerDialogueMemory {
  if (account.accountKind !== 'registered' || account.rehearsal) return { markdown: '' }

  const now = Date.now()
  const cup = latestSettledCup(account.progress?.racerCards)
  const race = recentNamedRace(diagnostics, state.tracks, now)
  const career = careerFact(account, state.career)
  const past = section('Past', [
    cup && `Latest settled Weekly Cup rank ${cup.rank} of ${cup.entrants}.`,
    race && raceLine(race.fact),
  ])
  const present = currentSection(account, state, career, now)
  const focused = focusedFact(cup, race, career, now)
  const markdown = boundedText([past, present].filter(Boolean).join('\n\n'), MAX_MEMORY_LENGTH)
  const selectedCar = state.preferences.car
  return { markdown, ...(focused ? { fact: focused } : {}),
    ...(isCarId(selectedCar) ? { car: CAR_SPECS[selectedCar].name } : {}) }
}
