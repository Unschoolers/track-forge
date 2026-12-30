import type { Vector2 } from '@/domain/model'
import { FUSE, MAX_COINS, type ObjectivePoint, type PlaygroundRules } from '@/domain/playground/model'

export function initialObjectives(kind: PlaygroundRules['kind']): PlaygroundRules {
  switch (kind) {
    case 'time-bomb': return { kind, seconds: FUSE.initial, bonus: FUSE.bonus }
    case 'coin-rush': return { kind, coins: [] }
    case 'precision-jump': return { kind, target: { x: 0, y: 0 }, unplaced: true }
  }
}

export function expandObjectives(rules: PlaygroundRules, center: Vector2, factor: number): PlaygroundRules {
  const move = (point: ObjectivePoint) => ({ ...point,
    x: center.x + (point.x - center.x) * factor, y: center.y + (point.y - center.y) * factor })
  if (rules.kind === 'coin-rush') return { ...rules, coins: rules.coins.map(move) }
  if (rules.kind === 'precision-jump' && !rules.unplaced) return { ...rules, target: move(rules.target) }
  return rules
}

export function objects(rules: PlaygroundRules): readonly ObjectivePoint[] {
  if (rules.kind === 'coin-rush') return rules.coins
  return rules.kind === 'precision-jump' && !rules.unplaced ? [rules.target] : []
}

/** A missing point removes the selection. A negative index places a new object. */
export function editObject(rules: PlaygroundRules, index: number, point?: ObjectivePoint): PlaygroundRules {
  if (rules.kind === 'precision-jump') {
    const { unplaced: _empty, ...placed } = rules
    return point ? { ...placed, target: { ...rules.target, ...point } } : { ...rules, unplaced: true }
  }
  if (rules.kind !== 'coin-rush') return rules
  if (!point) return { ...rules, coins: rules.coins.filter((_, i) => i !== index) }
  if (index < 0) return rules.coins.length === MAX_COINS ? rules : { ...rules, coins: [...rules.coins, point] }
  return { ...rules, coins: rules.coins.map((old, i) => i === index ? { ...old, ...point } : old) }
}
