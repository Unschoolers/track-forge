import type { ProfileAvatar } from '@/domain/progression/profileAvatars'
import { racerCardKey } from '@/presentation/racerArtwork'
import { racerCardRarity, type RacerCardAward } from '@/domain/progression/racerCards'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createRacerPortrait } from './racerPortrait'
import { cupStamp } from './racerReveal'

const RESULTS = 3
const TAP_SLOP = 10

function awardPortrait(award: RacerCardAward): ProfileAvatar {
  const rarity = racerCardRarity(award.rank, award.entrants)
  const ref = award.racerReward
  if (!ref) return { car: award.car, rarity }
  if ('starterId' in ref.avatar) return { starterId: ref.avatar.starterId, rarity: 'Common' }
  if ('car' in ref.avatar) return { car: ref.avatar.car, rarity: ref.avatar.rarity }
  return { car: award.car, rarity, racerReward: ref }
}

function statsFace(award: RacerCardAward, awards: readonly RacerCardAward[]): HTMLElement {
  const id = racerCardKey(award)
  const earned = awards.filter(item => item.revealed && racerCardKey(item) === id).sort((a, b) => b.week - a.week)
  const rarity = racerCardRarity(award.rank, award.entrants)
  const face = createUiSurface('div', 'collection-stats', 'artwork')
  const heading = element('div', 'stats-heading')
  heading.append(createRacerPortrait(rarity, awardPortrait(award)), element('strong', undefined, rarity))
  const best = element('div', 'stats-best')
  best.append(element('span', undefined, 'Best finish'), element('strong', undefined, `World #${award.rank}`),
    element('span', undefined, `Of ${award.entrants} racers`))
  const totals = element('dl', 'stats-totals')
  for (const [name, value] of [['Earned', earned.length], ['Wins', earned.filter(item => item.rank === 1).length],
    ['Podiums', earned.filter(item => item.rank <= RESULTS).length]] as const) {
    const stat = element('div')
    stat.append(element('dt', undefined, name), element('dd', undefined, String(value)))
    totals.append(stat)
  }
  const list = element('ol', 'stats-results')
  for (const item of earned.slice(0, RESULTS)) {
    const row = element('li')
    row.append(element('span', undefined, cupStamp(item.week)), element('strong', undefined, `#${item.rank} / ${item.entrants}`))
    list.append(row)
  }
  face.append(heading, best, totals, element('strong', 'stats-label', 'Recent cups'), list, element('small', undefined, 'Tap to return'))
  return face
}

export function attachCollectionStats(stage: HTMLElement, award: RacerCardAward, awards: readonly RacerCardAward[]): void {
  const card = stage.querySelector<HTMLElement>('.racer-reveal-card')
  const front = stage.querySelector<HTMLElement>('.racer-reveal-front')
  const back = stage.querySelector<HTMLElement>('.racer-reveal-back')
  if (!card || !front || !back) return
  back.dataset.rarity = card.dataset.rarity
  back.replaceChildren(statsFace(award, awards))
  const flip = createMenuAction('↻', 'collection-flip', () => {
    delete card.dataset.inspecting
    const stats = card.toggleAttribute('data-stats')
    back.setAttribute('aria-hidden', String(!stats))
    front.setAttribute('aria-hidden', String(stats))
    flip.setAttribute('aria-label', stats ? 'Show racer artwork' : 'Show card stats')
  })
  flip.classList.add('tf-menu-icon-action', 'collection-flip')
  flip.setAttribute('aria-label', 'Show card stats')
  stage.append(flip)
  let down: PointerEvent | undefined
  stage.addEventListener('pointerdown', event => { down = event })
  stage.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('button')) return
    if (down && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > TAP_SLOP) return
    flip.click()
  })
}
