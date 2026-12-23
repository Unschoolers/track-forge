import { isCarId, type CarId } from '../carId.js'
import { isWeeklyCupId } from '../race/weeklyEvents.js'
import { FORGE_PASS, SEASON_CHAMPIONSHIP } from './winterEdition.js'
import { backgroundRewardId, decodeBackgroundReward, type BackgroundReward } from './backgroundCollectible.js'

export type ForgeLane = 'free' | 'founder'
export type ForgeReward =
  | { readonly kind: 'spin' }
  | { readonly kind: 'card'; readonly car: CarId; readonly rarity: 'Common' | 'Legendary' }
  | { readonly kind: 'reaction'; readonly id: 'happy-santa' | 'cheeky-snowman' }
  | { readonly kind: 'sleigh' }
  | BackgroundReward

export type SeasonDefinition = {
  readonly id: string
  readonly revision: number
  readonly title: string
  readonly startsAt: number
  readonly endsAt: number
  readonly weeks: readonly number[]
  readonly levels: 20
  readonly advanced: boolean
  readonly welcome: ForgeReward | null
  readonly free: readonly (ForgeReward | null)[]
  readonly founder: readonly (ForgeReward | null)[]
  readonly theme: 'winter' | 'blue' | 'red' | 'green' | 'yellow'
}
export type SeasonRecord = { readonly state: 'draft' | 'published' | 'cancelled'; readonly definition: SeasonDefinition }
export type SeasonCommand = { readonly action: 'save' | 'publish' | 'cancel'; readonly definition: SeasonDefinition; readonly operationId: string }

const LEVELS = 20
const CARD_INTERVAL = 4
const SNOWMAN_DAY = 10
const CARS = ['blue', 'green', 'red', 'yellow'] as const
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const THEMES = ['winter', 'blue', 'red', 'green', 'yellow'] as const
const MAX_TITLE_LENGTH = 80
const MAX_WEEKS = 12
const MAX_DATE_MS = 8_640_000_000_000_000
const UTC_DAY_MS = 86_400_000

function winterReward(day: number, lane: ForgeLane): ForgeReward {
  if (day === SNOWMAN_DAY && lane === 'free') return { kind: 'reaction', id: 'cheeky-snowman' }
  if (day === LEVELS && lane === 'founder') return { kind: 'sleigh' }
  const car = CARS[(day - (lane === 'free' ? 1 : CARD_INTERVAL)) / CARD_INTERVAL]
  return car ? { kind: 'card', car, rarity: lane === 'free' ? 'Common' : 'Legendary' } : { kind: 'spin' }
}
export const winterSeason: SeasonDefinition = {
  ...FORGE_PASS, revision: 0, weeks: SEASON_CHAMPIONSHIP.weeks, advanced: true,
  welcome: { kind: 'reaction', id: 'happy-santa' }, theme: 'winter',
  free: Array.from({ length: LEVELS }, (_, index) => winterReward(index + 1, 'free')),
  founder: Array.from({ length: LEVELS }, (_, index) => winterReward(index + 1, 'founder')),
}

export function seasonReward(season: SeasonDefinition, day: number, lane: ForgeLane): ForgeReward | undefined {
  if (!Number.isInteger(day) || day < 0 || day > season.levels) return undefined
  if (day === 0) return lane === 'founder' ? season.welcome ?? undefined : undefined
  if (lane === 'founder' && !season.advanced) return undefined
  return season[lane][day - 1] ?? undefined
}

export function seasonSlots(season: SeasonDefinition): { day: number; lane: ForgeLane; reward: ForgeReward | undefined }[] {
  const lanes: readonly ForgeLane[] = season.advanced ? ['free', 'founder'] : ['free']
  return [
    { day: 0, lane: 'founder', reward: seasonReward(season, 0, 'founder') },
    ...Array.from({ length: season.levels }, (_, index) => lanes.map(lane => ({
      day: index + 1, lane, reward: seasonReward(season, index + 1, lane),
    }))).flat(),
  ]
}

export function isSeasonId(value: unknown): value is string {
  return typeof value === 'string' && (value === FORGE_PASS.id || UUID.test(value))
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function decodeReward(value: unknown): ForgeReward | null | undefined {
  if (value === null) return null
  if (!record(value)) return undefined
  if (value.kind === 'background') return decodeBackgroundReward(value)
  if (value.kind === 'spin' && Object.keys(value).length === 1) return { kind: 'spin' }
  if (value.kind === 'sleigh' && Object.keys(value).length === 1) return { kind: 'sleigh' }
  if (value.kind === 'reaction' && Object.keys(value).length === 2 &&
    (value.id === 'happy-santa' || value.id === 'cheeky-snowman')) return { kind: 'reaction', id: value.id }
  if (value.kind === 'card' && Object.keys(value).length === 3 && isCarId(value.car) &&
    (value.rarity === 'Common' || value.rarity === 'Legendary')) return { kind: 'card', car: value.car, rarity: value.rarity }
  return undefined
}

function decodeLane(value: unknown): (ForgeReward | null)[] | undefined {
  if (!Array.isArray(value) || value.length !== LEVELS) return undefined
  const rewards = Array.from(value, decodeReward)
  return rewards.every((reward): reward is ForgeReward | null => reward !== undefined) ? rewards : undefined
}

function validTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_DATE_MS
}

function validWeeks(value: unknown): value is number[] {
  return Array.isArray(value) && value.length <= MAX_WEEKS && value.every(isWeeklyCupId) &&
    value.every((week, index) => index === 0 || week - 7 === value[index - 1])
}

function validRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function validTitle(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_TITLE_LENGTH
}

export function decodeSeasonDefinition(value: unknown): SeasonDefinition | undefined {
  if (!record(value) || !isSeasonId(value.id) || !validRevision(value.revision) || !validTitle(value.title) ||
    !validTime(value.startsAt) || !validTime(value.endsAt) || !validWeeks(value.weeks) ||
    value.levels !== LEVELS || typeof value.advanced !== 'boolean') return undefined
  const welcome = decodeReward(value.welcome)
  const free = decodeLane(value.free)
  const founder = decodeLane(value.founder)
  const theme = THEMES.find(item => item === value.theme)
  if (welcome === undefined || welcome?.kind === 'spin' || !free || !founder || !theme) return undefined
  const definition: SeasonDefinition = {
    id: value.id, revision: value.revision, title: value.title, startsAt: value.startsAt, endsAt: value.endsAt,
    weeks: [...value.weeks], levels: LEVELS, advanced: value.advanced, welcome, free, founder, theme,
  }
  if (definition.id === FORGE_PASS.id && !matchesWinter(definition)) return undefined
  return definition
}

function matchesWinter(season: SeasonDefinition): boolean {
  return season.revision === winterSeason.revision && season.title === winterSeason.title &&
    season.startsAt === winterSeason.startsAt && season.endsAt === winterSeason.endsAt &&
    season.advanced === winterSeason.advanced && season.theme === winterSeason.theme &&
    JSON.stringify(season.weeks) === JSON.stringify(winterSeason.weeks) &&
    JSON.stringify(season.welcome) === JSON.stringify(winterSeason.welcome) &&
    JSON.stringify(season.free) === JSON.stringify(winterSeason.free) &&
    JSON.stringify(season.founder) === JSON.stringify(winterSeason.founder)
}

export function decodeSeasonRecord(value: unknown): SeasonRecord | undefined {
  if (!record(value) || (value.state !== 'draft' && value.state !== 'published' && value.state !== 'cancelled')) return undefined
  const definition = decodeSeasonDefinition(value.definition)
  return definition ? { state: value.state, definition } : undefined
}

export function seasonCollectibleKey(reward: ForgeReward): string | undefined {
  switch (reward.kind) {
    case 'spin': return undefined
    case 'card': return `card:${reward.car}:${reward.rarity}`
    case 'reaction': return `reaction:${reward.id}`
    case 'sleigh': return 'sleigh'
    case 'background': return backgroundRewardId(reward.artwork)
  }
}

function availableLevels(season: SeasonDefinition): number {
  const firstDate = Math.floor(season.startsAt / UTC_DAY_MS)
  const lastDate = Math.floor((season.endsAt - 1) / UTC_DAY_MS)
  return lastDate - firstDate + 1 + season.weeks.length
}

export function validateSeason(season: SeasonDefinition, others: readonly SeasonDefinition[] = []): string[] {
  const issues: string[] = []
  if (season.id === FORGE_PASS.id) issues.push('Winter Legends cannot be changed.')
  if (!season.title.trim()) issues.push('Enter a season title.')
  if (!season.weeks.length || !validWeeks(season.weeks)) issues.push('Choose consecutive Cup weeks.')
  if (season.startsAt < FORGE_PASS.endsAt || season.endsAt <= season.startsAt) issues.push('Choose a valid window after Winter Legends.')
  const otherSeasons = [winterSeason, ...others].filter(other => other.id !== season.id)
  if (otherSeasons.some(other => season.startsAt < other.endsAt && other.startsAt < season.endsAt))
    issues.push('The season overlaps another published season.')
  if (otherSeasons.some(other => other.weeks.some(week => season.weeks.includes(week))))
    issues.push('A Cup is assigned to another published season.')
  if (season.endsAt > season.startsAt && availableLevels(season) < season.levels)
    issues.push('The schedule cannot reach all 20 levels through daily quests and Cups.')
  if (!season.welcome || season.welcome.kind === 'spin') issues.push('Choose a welcome collectible.')
  const slots = seasonSlots(season)
  if (slots.some(slot => !slot.reward && slot.day > 0)) issues.push('Fill every enabled level slot.')
  const keys = slots.flatMap(({ reward }) => reward ? [seasonCollectibleKey(reward)].filter((key): key is string => key !== undefined) : [])
  if (new Set(keys).size !== keys.length) issues.push('A collectible can only appear once in a season.')
  return issues
}

export function newSeason(id: string, source: SeasonDefinition = winterSeason): SeasonDefinition {
  const copyLane = (lane: readonly (ForgeReward | null)[]) => lane.map(reward => reward?.kind === 'spin' ? { kind: 'spin' } as const : null)
  return {
    id, revision: 0, title: '', startsAt: 0, endsAt: 0, weeks: [], levels: LEVELS,
    advanced: source.advanced, welcome: null, free: copyLane(source.free), founder: copyLane(source.founder), theme: source.theme,
  }
}
