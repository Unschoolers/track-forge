import { PASS_NAME } from '@/domain/gameBrand'
import { FORGE_PASS, forgeCardSlot } from '@/domain/progression/forgePass'
import { WINTER_DRIVER_LABEL, type winterCard } from '@/domain/progression/winterCards'
import { createUiSurface, element } from '@/ui/dom'
import { createRacerPortrait } from './racerPortrait'

const dates = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

export function seasonCardBack(card: NonNullable<ReturnType<typeof winterCard>>): HTMLElement {
  const { car, rarity } = card
  const slot = forgeCardSlot(car, rarity)
  const face = createUiSurface('div', 'season-card-back', 'artwork')
  const heading = element('div', 'season-back-heading')
  const identity = element('div')
  identity.append(element('small', '', rarity), element('strong', '', WINTER_DRIVER_LABEL[car]))
  heading.append(createRacerPortrait(card.label, { car, rarity, edition: FORGE_PASS.id }), identity)
  const milestone = element('div', 'season-milestone')
  milestone.append(element('small', '', PASS_NAME), element('strong', '', `Level ${slot.day}`),
    element('span', '', slot.lane === 'founder' ? 'Advanced track' : 'Free track'))
  face.append(heading, milestone, element('strong', 'season-back-title', FORGE_PASS.title),
    element('span', 'season-dates', dates.formatRange(FORGE_PASS.startsAt, FORGE_PASS.endsAt - 1)),
    element('small', 'season-return', 'Tap to return'))
  return face
}
