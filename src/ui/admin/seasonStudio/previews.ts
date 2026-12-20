import { SEASON_CHAMPIONSHIP_FEATURE } from '@/domain/progression/seasonalFeatureRegistry'
import { aggregateChampionship } from '@/domain/race/seasonChampionship'
import { renderChampionshipStandings } from '@/ui/components/seasonChampionshipPanel'
import { CAR_PALETTE, PAINT_RARITIES } from '@/domain/progression/carPaint'
import { FORGE_PASS, forgeLevel } from '@/domain/progression/forgePass'
import type { QuestPeriod } from '@/domain/progression/quests'
import { element } from '@/ui/dom'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import { createForgePassModal } from '@/ui/modals/forgePassModal'
import { showForgeWheel } from '@/ui/modals/forgePassWheel'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { createPromotionModal, winterPromotion } from '@/ui/modals/promotion'
import { createQuestsModal } from '@/ui/modals/questsModal'
import type { FramingClient } from './cardFraming'
import { drawPreviewPaint, type SeasonSession } from './session'
import '@/styles/modal-frame.css'
import '@/styles/home-menu.css'
import '@/styles/reward-row.css'
import '@/styles/quests.css'
import '@/styles/menu-dialogs.css'

export type PracticeOutcome = 'Random' | typeof PAINT_RARITIES[number]

/** Keep the game dialog outside the admin shell so it gets its own focus and glass surfaces. */
function previewDialog(refresh: () => void) {
  const dialog = element('dialog', 'season-preview')
  dialog.id = 'ui-root'
  dialog.setAttribute('aria-label', 'Season preview')
  let dismissGlass: (() => void) | undefined

  let cancel = close
  function suspend() {
    cancel = close
    dismissGlass?.()
    dismissGlass = undefined
    if (dialog.open) dialog.close()
    dialog.replaceChildren()
    dialog.remove()
  }

  function close() {
    suspend()
    refresh()
  }

  dialog.addEventListener('cancel', event => {
    event.preventDefault()
    cancel()
  })

  function show(screen: HTMLElement, onCancel = close) {
    cancel = onCancel
    dismissGlass?.()
    dialog.replaceChildren(screen)
    if (!dialog.open) {
      const app = document.getElementById('app')
      if (!app) throw new Error('Missing admin shell')
      app.append(dialog)
      dialog.showModal()
    }
    dismissGlass = attachMenuGlass(dialog, screen)
    screen.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }

  return { show, close, suspend }
}

export function createSeasonPreviews(session: SeasonSession, refresh: () => void, framing?: FramingClient) {
  const { show, close, suspend } = previewDialog(refresh)
  let outcome: PracticeOutcome = 'Random'
  let hidden = false
  let seenOn: number | undefined

  function pass(initialView: 'pass' | 'wheel' = 'pass') {
    show(createForgePassModal({
      readCardFraming: framing?.read, now: session.now, progress: session.progress, daily: session.ledger.daily, featured: session.featured, initialView,
      spin: async spin => session.spin(spin), close, quests: () => quests(() => pass()),
    }))
  }

  function quests(back = close, selected?: QuestPeriod) {
    const { ledger, progress, featured, now } = session
    show(createQuestsModal({ ledger, error: null, featuredPaintCar: featured, accountKind: 'registered',
      ...(progress ? { forgePass: progress } : {}) }, back, claim => {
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
    show(createPromotionModal(winterPromotion, preference, Math.min(session.now, FORGE_PASS.endsAt - 1), close, () => pass()))
  }

  function championship() {
    const { definition, preview } = SEASON_CHAMPIONSHIP_FEATURE
    const frame = createModalFrame(definition.title, 'Preview', close)
    const finishes = definition.weeks.map((week, index) => ({ racer: 'Preview racer', week, place: preview.places[index] ?? 1 }))
    const scores = aggregateChampionship(finishes)
    const entries = scores.map(({ racer, ...score }) => ({ ...score, name: racer, mine: true }))
    const cups = definition.weeks.map((week, index) => ({ week, status: 'settled' as const, title: `Cup ${index + 1}` }))
    frame.body.append(renderChampionshipStandings({ seasonId: definition.id, final: true, cups, entries, mine: entries[0] ?? null }))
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
    show, close, suspend, banner, pass, quests, practice, championship, framing,
    get outcome() { return outcome },
    set outcome(value: PracticeOutcome) { outcome = value },
    get bannerState() {
      if (session.ended) return 'Last day replay'
      if (hidden) return 'Hidden by player'
      if (forgeLevel(session.progress) === FORGE_PASS.levels) return 'Pass complete'
      return seenOn === session.day ? 'Seen today' : 'Ready on Home'
    },
    reset() { outcome = 'Random'; hidden = false; seenOn = undefined; suspend() },
  }
}

export type SeasonPreviews = ReturnType<typeof createSeasonPreviews>
