import { PASS_NAME } from '@/domain/gameBrand'
import { FORGE_PASS, type ForgeLane } from '@/domain/progression/forgePass'
import type { ProgressionHistory } from '@/domain/progression/progressionHistory'
import type { SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { WINTER_DRIVER_LABEL, type winterCard } from '@/domain/progression/winterCards'
import { createUiSurface, element } from '@/ui/dom'
import { createRacerPortrait } from './racerPortrait'

const dates = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

export interface SeasonCardPlacement {
  readonly season: Pick<SeasonDefinition, 'id' | 'title' | 'startsAt' | 'endsAt'>
  readonly day: number
  readonly lane: ForgeLane
}

export function seasonCardMilestone(day: number): string {
  return day === 0 ? 'Welcome' : `Level ${day}`
}

export function seasonCardTitle(placement: SeasonCardPlacement): string {
  return placement.season.title.trim() || 'Untitled season'
}

export type ReadSeasonCardHistory = () => Promise<ProgressionHistory>

const LEGACY_ACQUISITION = 'December 2026'

async function showAcquisitionDate(label: HTMLElement, outfitId: string, readHistory: ReadSeasonCardHistory) {
  try {
    const history = await readHistory()
    const acquisition = history.seasonCardDates?.find(item => item.outfitId === outfitId)
    label.textContent = acquisition ? `Obtained on ${dates.format(acquisition.at)}` : LEGACY_ACQUISITION
  } catch (error) {
    console.warn('Could not read season card acquisition date.', error)
    label.textContent = 'Acquisition date unavailable'
  }
}

function cardDate(outfitId: string, placement: SeasonCardPlacement, preview: boolean, readHistory?: ReadSeasonCardHistory) {
  if (preview) {
    const { startsAt, endsAt } = placement.season
    return endsAt > startsAt ? element('span', 'season-dates', dates.formatRange(startsAt, endsAt - 1)) : undefined
  }
  const label = element('span', 'season-dates', readHistory ? 'Loading acquisition date…' : LEGACY_ACQUISITION)
  if (readHistory) void showAcquisitionDate(label, outfitId, readHistory)
  return label
}

export function seasonCardBack(card: NonNullable<ReturnType<typeof winterCard>>, placement: SeasonCardPlacement,
  preview: boolean, readHistory?: ReadSeasonCardHistory): HTMLElement {
  const { car, rarity } = card
  const { day, lane } = placement
  const face = createUiSurface('div', 'season-card-back', 'artwork')
  const heading = element('div', 'season-back-heading')
  const identity = element('div')
  identity.append(element('small', '', rarity), element('strong', '', WINTER_DRIVER_LABEL[car]))
  heading.append(createRacerPortrait(card.label, { car, rarity, edition: FORGE_PASS.id }), identity)
  const milestone = element('div', 'season-milestone')
  const track = lane === 'founder' ? 'Advanced track' : 'Free track'
  milestone.append(element('small', '', PASS_NAME), element('strong', '', seasonCardMilestone(day)),
    element('span', '', day === 0 ? 'First activity' : track))
  face.append(heading, milestone, element('strong', 'season-back-title', seasonCardTitle(placement)))
  const date = cardDate(card.outfitId, placement, preview, readHistory)
  if (date) face.append(date)
  face.append(element('small', 'season-return', 'Tap to return'))
  return face
}
