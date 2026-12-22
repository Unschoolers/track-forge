import { avatarAsset } from '@/domain/contentStudio/racers'
import type { ProfileAvatar } from '@/domain/progression/profileAvatars'
import { racerCardKey } from '@/presentation/racerArtwork'
import { racerCardRarity, type RacerCardAward } from '@/domain/progression/racerCards'
import { createUiSurface, element } from '@/ui/dom'
import { attachCardFlip } from './cardFlip'
import { createRacerPortrait } from './racerPortrait'
import { weeklyCup } from '@/domain/race/cupLeaderboard'

export function cupStamp(week: number): string {
  const cup = weeklyCup(week)
  const format = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  return format.formatRange(new Date(cup.startsAt), new Date(cup.endsAt - 1))
}

const RESULTS = 3

function awardPortrait(award: RacerCardAward): ProfileAvatar {
  const rarity = racerCardRarity(award.rank, award.entrants)
  const ref = award.racerReward
  if (!ref) return { car: award.car, rarity }
  const avatar = avatarAsset(ref, rarity)
  if ('starterId' in avatar) return { starterId: avatar.starterId, rarity: 'Common' }
  if ('car' in avatar) return { car: avatar.car, rarity: avatar.rarity }
  return { car: award.car, rarity, racerReward: ref }
}

function statsFace(award: RacerCardAward, awards: readonly RacerCardAward[]): HTMLElement {
  const id = racerCardKey(award)
  const earned = awards.filter(item => item.revealed && racerCardKey(item) === id).sort((a, b) => b.week - a.week)
  const rarity = racerCardRarity(award.rank, award.entrants)
  const face = createUiSurface('div', 'collection-stats', 'artwork')
  const heading = element('div', 'stats-heading')
  const portrait = createRacerPortrait(rarity, awardPortrait(award))
  if (portrait.querySelector('img')) portrait.dataset.rarity = rarity
  heading.append(portrait, element('strong', undefined, rarity))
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
  attachCardFlip(stage, statsFace(award, awards), 'Show card stats')
}
