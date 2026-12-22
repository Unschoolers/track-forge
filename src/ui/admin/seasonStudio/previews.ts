import { SEASON_CHAMPIONSHIP_FEATURE } from '@/domain/progression/seasonalFeatureRegistry'
import { aggregateChampionship } from '@/domain/race/seasonChampionship'
import { renderChampionshipStandings } from '@/ui/components/seasonChampionshipPanel'
import { CAR_PALETTE, PAINT_RARITIES } from '@/domain/progression/carPaint'
import { forgeLevel } from '@/domain/progression/forgePass'
import { winterSeason } from '@/domain/progression/seasonDefinition'
import type { QuestPeriod } from '@/domain/progression/quests'
import type { QuestSnapshot } from '@/application/progression/questService'
import { previewDialog } from '../previewDialog'
import { createForgePassModal } from '@/ui/modals/forgePassModal'
import { showForgeWheel } from '@/ui/modals/forgePassWheel'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { createPromotionModal, seasonPromotion, type ReadPoster } from '@/ui/modals/promotion'
import { createQuestsModal } from '@/ui/modals/questsModal'
import type { ReadFraming } from '@/ui/components/seasonCardScene'
import { drawPreviewPaint, type SeasonSession } from './session'
import '@/styles/modal-frame.css'
import '@/styles/home-menu.css'
import '@/styles/reward-row.css'
import '@/styles/quests.css'
import '@/styles/menu-dialogs.css'

export type PracticeOutcome = 'Random' | typeof PAINT_RARITIES[number]

function questPass({ season, progress, ended }: SeasonSession): Pick<QuestSnapshot, 'forgePass' | 'currentSeason' | 'seasonPasses'> {
  if (season.id === winterSeason.id) return progress ? { forgePass: progress } : {}
  return { ...(ended ? {} : { currentSeason: season }), ...(progress ? { seasonPasses: [{ season, progress }] } : {}) }
}

export function createSeasonPreviews(session: SeasonSession, refresh: () => void, readCardFraming?: ReadFraming,
  readPoster?: ReadPoster) {
  const { show, close, suspend } = previewDialog(refresh)
  let outcome: PracticeOutcome = 'Random'
  let advanced = session.season.advanced
  let hidden = false
  let seenOn: number | undefined

  function pass(initialView: 'pass' | 'wheel' = 'pass') {
    show(createForgePassModal({
      advanced, readCardFraming, readPoster, season: session.season, now: session.now, progress: session.progress, daily: session.ledger.daily, featured: session.featured, initialView,
      spin: async spin => session.spin(spin), spinTen: async spins => spins.map(spin => session.spin(spin)),
      close, quests: () => quests(() => pass()),
    }))
  }

  function quests(back = close, selected?: QuestPeriod) {
    const { ledger, featured, now } = session
    show(createQuestsModal({ ledger, error: null, featuredPaintCar: featured, accountKind: 'registered',
      ...questPass(session) }, back, claim => {
      session.claim(claim)
      quests(back, claim.period)
    }, {
      now, selected, claimAll: (claims, period) => {
        for (const claim of claims) session.claim(claim)
        quests(back, period)
      },
    }))
  }

  function banner() {
    const preference = {
      hidden, eligible: !hidden && seenOn !== session.day,
      save(value: boolean) { hidden = value; seenOn = session.day },
    }
    // Manual replay is always available, even after the simulated season has closed.
    show(createPromotionModal(seasonPromotion(session.season, readPoster), preference, Math.min(session.now, session.season.endsAt - 1), close, () => pass()))
  }

  function championship() {
    const { preview } = SEASON_CHAMPIONSHIP_FEATURE
    const { season } = session
    const frame = createModalFrame(`${season.title || 'Untitled season'} Championship`, 'Preview', close)
    const finishes = season.weeks.map((week, index) => ({ racer: 'Preview racer', week, place: preview.places[index] ?? 1 }))
    const scores = aggregateChampionship(finishes, season)
    const entries = scores.map(({ racer, ...score }) => ({ ...score, name: racer, mine: true }))
    const cups = season.weeks.map((week, index) => ({ week, status: 'settled' as const, title: `Cup ${index + 1}` }))
    frame.body.append(renderChampionshipStandings({ seasonId: season.id, final: true, cups, entries, mine: entries[0] ?? null }, season))
    show(frame.overlay)
  }

  function practice() {
    const frame = createModalFrame('Paint Wheel', `Practice · ${outcome}`, close, 'forge-pass')
    let turn = 0
    function play() {
      showForgeWheel(frame, session.featured, {
        turn: turn++,
        request: async () => {
          if (outcome === 'Random') return drawPreviewPaint(session.featured)
          const paint = CAR_PALETTE[session.featured][PAINT_RARITIES.indexOf(outcome)]
          if (!paint) throw new Error('Invalid practice rarity')
          return paint
        },
        record: () => 'Spin again',
        next: play,
      })
    }
    play()
    show(frame.overlay)
  }

  return {
    show, close, suspend, banner, pass, quests, practice, championship, readCardFraming, readPoster, season: session.season,
    get advanced() { return advanced },
    set advanced(value: boolean) { advanced = value },
    get outcome() { return outcome },
    set outcome(value: PracticeOutcome) { outcome = value },
    get bannerState() {
      if (session.ended) return 'Last day replay'
      if (hidden) return 'Hidden by player'
      if (forgeLevel(session.progress) === session.season.levels) return 'Pass complete'
      return seenOn === session.day ? 'Seen today' : 'Ready on Home'
    },
    reset() { outcome = 'Random'; hidden = false; seenOn = undefined; suspend() },
  }
}

export type SeasonPreviews = ReturnType<typeof createSeasonPreviews>
