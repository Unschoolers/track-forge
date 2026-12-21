import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { REACTION_GRIDS, isGridReaction } from '@/domain/progression/raceReactions'
import { element } from '@/ui/dom'
import baseAtlas from '@/assets/ui/helmet-reactions.webp'
import seriously from '@/assets/ui/reactions/seriously.webp'
import brakeFailure from '@/assets/ui/reactions/brake-failure.webp'
import overheated from '@/assets/ui/reactions/overheated.webp'
import frozen from '@/assets/ui/reactions/frozen.webp'
import wigglyToes from '@/assets/ui/reactions/wiggly-toes.webp'
import speedingPolice from '@/assets/ui/reactions/speeding-police.webp'
import offTheRails from '@/assets/ui/reactions/off-the-rails.webp'
import trashTalk from '@/assets/ui/reactions/trash-talk.webp'
import happySanta from '@/assets/seasonal/winter-legends-2026/reactions/happy-santa.webp'
import cheekySnowman from '@/assets/seasonal/winter-legends-2026/reactions/cheeky-snowman.webp'

const rows = { smile: 0, cry: 1, angry: 2, kiss: 3, skull: 4, peace: 5, cool: 6, taunt: 7 } as const
const atlases = { seriously, 'brake-failure': brakeFailure, overheated, frozen,
  'wiggly-toes': wigglyToes, 'speeding-police': speedingPolice, 'off-the-rails': offTheRails,
  'trash-talk': trashTalk, 'happy-santa': happySanta, 'cheeky-snowman': cheekySnowman } as const

export function reactionAtlas(id: RaceReaction): { source: string; row?: number } {
  return isGridReaction(id) ? { source: atlases[id] } : { source: baseAtlas, row: rows[id] }
}

export function createRaceReaction(id: RaceReaction, decorative = false) {
  const icon = element('span', 'race-reaction')
  if (isGridReaction(id)) {
    const { columns } = REACTION_GRIDS[id]
    icon.dataset.reactionGrid = String(columns)
    icon.style.setProperty('--reaction-atlas', `url("${atlases[id]}")`)
  } else icon.style.setProperty('--reaction-y', `${rows[id] * 100 / 7}%`)
  if (decorative) icon.setAttribute('aria-hidden', 'true')
  else {
    icon.setAttribute('role', 'img')
    icon.setAttribute('aria-label', id)
  }
  return icon
}
