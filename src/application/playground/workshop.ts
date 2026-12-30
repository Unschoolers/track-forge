import type { SavedPlayground } from '@/application/ports/playgroundStore'
import type { Track, Vector2 } from '@/domain/model'
import { starterLevel } from '@/domain/playground/levels'
import { COIN_RADIUS, FUSE, MAX_COINS, type PlaygroundLevel, type PlaygroundRules } from '@/domain/playground/model'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { MINIMUM_EDITOR_SPRINT_LENGTH } from '@/domain/track/trackValidation'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'

const DEFAULT_JUMP_DISTANCE = 200
const HISTORY_LIMIT = 80
type Game = PlaygroundRules['kind']

function draftRules(kind: Game, geometry: TrackGeometry): PlaygroundRules {
  switch (kind) {
    case 'time-bomb': return { kind, seconds: FUSE.initial, bonus: FUSE.bonus }
    case 'coin-rush': return { kind, coins: [] }
    case 'precision-jump': {
      const lip = geometry.path.roadSurface.jumpLips[0]
      if (!lip) return { kind, target: geometry.start.position }
      return { kind, target: {
        x: Math.round(lip.center.x + lip.tangent.x * DEFAULT_JUMP_DISTANCE),
        y: Math.round(lip.center.y + lip.tangent.y * DEFAULT_JUMP_DISTANCE),
      } }
    }
  }
}

function closestCoin(coins: readonly Vector2[], point: Vector2, tolerance: number) {
  let best = Math.max(COIN_RADIUS, tolerance)
  let hit = -1
  coins.forEach((coin, index) => {
    const distance = Math.hypot(coin.x - point.x, coin.y - point.y)
    if (distance < best) { best = distance; hit = index }
  })
  return hit
}

/** Independent objective history. Changing a mini-game never edits the road or editor undo stack. */
export class ObjectiveDraft {
  private readonly past: PlaygroundRules[] = []
  private readonly future: PlaygroundRules[] = []

  constructor(public level: PlaygroundLevel) {}

  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }

  change(rules: PlaygroundRules) {
    this.past.push(this.level.rules)
    if (this.past.length > HISTORY_LIMIT) this.past.shift()
    this.future.length = 0
    this.level = { track: this.level.track, rules }
  }

  history(redo: boolean) {
    const next = (redo ? this.future : this.past).pop()
    if (!next) return
    const destination = redo ? this.past : this.future
    destination.push(this.level.rules)
    this.level = { track: this.level.track, rules: next }
  }

  place(point: Vector2, tolerance: number): string | undefined {
    const { rules } = this.level
    if (rules.kind === 'precision-jump') this.change({ ...rules, target: point })
    if (rules.kind !== 'coin-rush') return
    const hit = closestCoin(rules.coins, point, tolerance)
    if (hit < 0 && rules.coins.length >= MAX_COINS) return `Limit reached. Tap one of the ${MAX_COINS} coins to remove it.`
    const coins = hit < 0 ? [...rules.coins, point] : rules.coins.filter((_, index) => index !== hit)
    this.change({ ...rules, coins })
  }
}

/** A blank arena needs a safe road spawn for the shared vehicle and recovery systems. */
function playableDraft(track: Track, kind: Game): Track {
  if (kind !== 'coin-rush' || track.points.length !== 0) return track
  return {
    ...track, routeKind: 'point-to-point', start: { ratio: 0, reversed: false },
    points: [{ x: 0, y: 0, surface: 'street' }, { x: MINIMUM_EDITOR_SPRINT_LENGTH, y: 0, surface: 'street' }],
    recoveryCheckpoints: [], autoCheckpoints: false,
  }
}

export class PlaygroundWorkshop {
  private readonly drafts = new Map<string, ObjectiveDraft>()
  private track?: Track
  kind: Game = 'time-bomb'
  source: 'draft' | 'starter' | 'saved' = 'starter'
  saved: SavedPlayground | undefined

  select(saved: SavedPlayground): void {
    this.clearSaved()
    this.saved = saved
    this.kind = saved.level.rules.kind
    this.source = 'saved'
    this.drafts.set(`saved/${this.kind}`, new ObjectiveDraft(saved.level))
  }

  clearSaved(): void {
    for (const key of this.drafts.keys()) if (key.startsWith('saved/')) this.drafts.delete(key)
    this.saved = undefined
    if (this.source === 'saved') this.source = 'starter'
  }

  private createLevel(track: Track, geometry: TrackGeometryService): PlaygroundLevel {
    if (this.source === 'starter') return starterLevel(this.kind, normalizeTrackEnvironmentId(track.environmentId))
    const course = this.source === 'saved' && this.saved ? this.saved.level.track : playableDraft(track, this.kind)
    return { track: course, rules: draftRules(this.kind, geometry.get(course)) }
  }

  open(track: Track, geometry: TrackGeometryService): ObjectiveDraft {
    if (this.track?.id !== track.id) {
      this.drafts.clear()
      this.saved = undefined
      this.source = track.points.length > 1 ? 'draft' : 'starter'
    }
    this.track = track
    const key = `${this.source}/${this.kind}`
    const existing = this.drafts.get(key)
    if (existing) {
      if (this.source === 'draft') existing.level = { track: playableDraft(track, this.kind), rules: existing.level.rules }
      return existing
    }
    const draft = new ObjectiveDraft(this.createLevel(track, geometry))
    this.drafts.set(key, draft)
    return draft
  }
}
