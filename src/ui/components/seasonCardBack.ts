import { PASS_NAME } from '@/domain/gameBrand'
import { FORGE_PASS, type ForgeLane } from '@/domain/progression/forgePass'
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

export function seasonCardBack(card: NonNullable<ReturnType<typeof winterCard>>, placement: SeasonCardPlacement): HTMLElement {
  const { car, rarity } = card
  const { season, day, lane } = placement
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
  if (season.endsAt > season.startsAt) {
    face.append(element('span', 'season-dates', dates.formatRange(season.startsAt, season.endsAt - 1)))
  }
  face.append(element('small', 'season-return', 'Tap to return'))
  return face
}
