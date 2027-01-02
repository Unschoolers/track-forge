import { ArcadePanel } from '@/ui/playground/arcadePanel'
import type { PlaygroundLevel } from '@/domain/playground/model'
import { starterLevel } from '@/domain/playground/levels'
import type { ArcadeBoard, ArcadeCard } from '@/domain/playground/arcade'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { playerTuningForBuild } from '@/domain/race/playerTuning'
import { menuState, noop, onDispose } from './fixtures'
import { unavailable } from './cloudFixture'

const bomb: ArcadeCard = { name: 'Fuse Alley', kind: 'time-bomb', revision: 'first' }
const rush: ArcadeCard = { name: 'Gold Coast', kind: 'coin-rush', revision: 'second' }
const jump: ArcadeCard = { name: 'Skyline Ramp', kind: 'precision-jump', revision: 'third' }

function results(card: ArcadeCard): ArcadeBoard {
  const playerTuning = playerTuningForBuild('red', { speed: 6, acceleration: 4, handling: 5, braking: 5, offroad: 5 })
  const best = { car: 'red' as const, count: 7, timeMs: 6789, distance: 31.36, ...(playerTuning ? { playerTuning } : {}) }
  return { revision: card.revision, best, entries: [
    { name: 'Mika', mine: false, car: 'green', count: 8, timeMs: 7201, distance: 12.03 },
    { ...best, name: 'JulienQC', mine: true },
    { name: 'Racing Finch', mine: false, car: 'yellow', count: 7, timeMs: 7901, distance: 37.52 },
  ] }
}

function previewCourse(card: ArcadeCard): PlaygroundLevel {
  const level = starterLevel(card.kind, 'cityscape')
  if (card.kind === 'time-bomb') return level
  if (card.kind === 'precision-jump') {
    const diagonal = .7
    const points = level.track.points.map(point => ({ ...point, x: point.x * diagonal, y: -point.x * diagonal }))
    return { track: { ...level.track, points }, rules: { kind: card.kind, seconds: 8, target: { x: 910, y: -910 } } }
  }
  const turns = [
    { x: 100, y: 970 }, { x: 125, y: 720 }, { x: 380, y: 485 }, { x: 645, y: 280 },
    { x: 580, y: 100 }, { x: 230, y: 85 }, { x: 80, y: 260 }, { x: 330, y: 485 }, { x: 725, y: 690 },
  ]
  const points = turns.map(point => ({ ...point, surface: 'street' as const }))
  const halfway = .5
  const coins = points.slice(1).flatMap((point, i) => {
    const last = points[i] ?? point
    return [{ x: (point.x + last.x) * halfway, y: (point.y + last.y) * halfway }, point]
  })
  return { track: { ...level.track, points }, rules: { kind: card.kind, seconds: 14, coins } }
}

function arcadeState() {
  const state = menuState()
  const blue = { speed: 10, acceleration: 7, handling: 5, braking: 1, offroad: 2 }
  return { ...state, preferences: { ...state.preferences, profileAvatarId: 'starter:champion', playerBuilds: { ...DEFAULT_PLAYER_BUILDS, blue } } }
}

type Preview = 'scores' | 'best' | 'standings' | 'loading' | 'empty' | 'verifying' | 'verified' | 'retry'

/** Isolated, read-only preview. There is no verifier or database connection. */
export function arcadePreview(mode: Preview = 'scores') {
  const card = mode === 'empty' ? bomb : mode === 'scores' || mode === 'standings' || mode === 'loading' ? rush : jump
  const live = [bomb, rush, jump]
  const board = (item: ArcadeCard) => mode === 'empty' ? { revision: item.revision, entries: [] } : results(item)
  const panel = new ArcadePanel({
    active: () => true, ranked: () => true,
    catalog: async () => live, discovery: async () => ({ live }),
    opening: async item => mode === 'loading' ? new Promise<never>(noop) : { level: previewCourse(item), board: board(item) },
    course: async item => previewCourse(item),
    board: async item => board(item),
    publishedDrafts: unavailable, stage: unavailable,
    submit: async item => {
      if (mode === 'retry') throw new Error('Preview offline')
      const board = results(item)
      if (mode === 'best') {
        const entries = board.entries.map(entry => entry.mine
          ? { ...entry, name: 'Five nights at the harbor', mine: false, distance: 24.13 } : entry)
        return { ...board, entries }
      }
      return mode === 'verifying' ? new Promise<never>(noop) : board
    },
  }, live)
  const finish = card === jump ? {
    proof: {}, result: { remaining: 0, count: 1, distance: 31.36, collected: new Set<number>(), outcome: 'complete' as const },
  } : {}
  const view = panel.show({ type: 'arcade', card, ...finish }, { dispatch: noop, snapshot: arcadeState }, new TrackGeometryService(), noop)
  if (mode === 'standings') queueMicrotask(() => view.element.querySelector<HTMLButtonElement>('[data-action="arcade-leaderboard"]')?.click())
  return onDispose(view.element, view.dispose)
}
