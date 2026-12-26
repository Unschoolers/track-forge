import { expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { NEARBY_TIRE_ACTIVITY } from '@/application/multiplayer/raceWire'
import { PAINT_COLORS } from '@/domain/progression/paintColors'
import { NearbyTireEffects, type NearbyEffectPose } from '@/phaser/rendering/nearbyTireEffects'
import { playerTireColors } from '@/phaser/rendering/playerTireColors'

const MARKS_AND_SMOKE = NEARBY_TIRE_ACTIVITY.streaks | NEARBY_TIRE_ACTIVITY.smoke
const color = (value: string) => Number.parseInt(value.slice(1), 16)

function frame(slot: number, x: number, sampleTimeMs: number, raised = false): NearbyEffectPose {
  return { raised, pose: { slot, t: sampleTimeMs, car: 'blue', x, y: 0, angle: 0, z: raised ? 12 : 0,
    structureRunId: raised ? 'bridge' : null, tireActivity: MARKS_AND_SMOKE, sampleTimeMs, recovery: 1,
    nearbyAppearance: { car: 'blue', paint: 'factory', finish: 'matte',
      streaks: slot === 1 ? 'gold' : 'cyan', smoke: slot === 1 ? 'violet' : 'lime' },
  } }
}

function graphics() {
  const draw = { lineStyle: vi.fn(), lineBetween: vi.fn(), fillStyle: vi.fn(), fillCircle: vi.fn() }
  return { draw, layer: draw as unknown as Phaser.GameObjects.Graphics }
}

it('draws independently tinted tracks and smoke for two live slots on separate decks', () => {
  const effects = new NearbyTireEffects('high')
  effects.advance([frame(1, 0, 100), frame(2, 10, 100, true)], 1, true)
  const births = effects.advance([frame(1, 21, 220), frame(2, 31, 220, true)], 9, true)
  expect(births.map(({ particle, colors }) => [particle.raised ?? false, colors?.smoke])).toEqual([
    [false, color(PAINT_COLORS.violet.swatch)], [true, color(PAINT_COLORS.lime.swatch)],
  ])
  const lower = graphics(), upper = graphics()
  effects.draw(lower.layer, { raised: false, marks: 64, smoke: 12 })
  effects.draw(upper.layer, { raised: true, marks: 64, smoke: 12 })
  expect(lower.draw.lineBetween).toHaveBeenCalledTimes(2)
  expect(upper.draw.lineBetween).toHaveBeenCalledTimes(2)
  expect(lower.draw.lineStyle).toHaveBeenCalledWith(1.5, color(PAINT_COLORS.gold.swatch), .92)
  expect(upper.draw.lineStyle).toHaveBeenCalledWith(1.5, color(PAINT_COLORS.cyan.swatch), .92)
  expect(lower.draw.fillStyle).toHaveBeenCalledWith(color(PAINT_COLORS.violet.swatch), expect.any(Number))
  expect(upper.draw.fillStyle).toHaveBeenCalledWith(color(PAINT_COLORS.lime.swatch), expect.any(Number))
})

it('does not revive held or stale activity, bridge cuts, recovery, or a departed slot', () => {
  const effects = new NearbyTireEffects('high')
  const held = frame(1, 10, 220)
  effects.advance([frame(1, 0, 100)], 1, true)
  expect(effects.advance([held], 9, true)).toHaveLength(1)
  expect(effects.advance([held], 21, true)).toHaveLength(0)
  const { tireActivity, ...stalePose } = held.pose
  expect(tireActivity).toBe(MARKS_AND_SMOKE)
  expect(effects.advance([{ ...held, pose: stalePose }], 25, true)).toHaveLength(0)
  expect(effects.advance([held], 27, true)).toHaveLength(0)
  expect(effects.advance([frame(1, 500, 350)], 29, true)).toHaveLength(0)
  const recovery = frame(1, 30, 470)
  expect(effects.advance([{ ...recovery, pose: { ...recovery.pose, recovery: 2 } }], 33, true)).toHaveLength(0)
  expect(effects.advance([frame(1, 45, 590, true)], 38, true)).toHaveLength(0)
  effects.advance([], 40, true)
  expect(effects.advance([frame(1, 60, 710, true)], 46, true)).toHaveLength(0)
  const graphicsAfterExpiry = graphics()
  effects.advance([], 150, true)
  effects.draw(graphicsAfterExpiry.layer, { raised: false, marks: 64, smoke: 12 })
  expect(graphicsAfterExpiry.draw.lineBetween).not.toHaveBeenCalled()
  expect(graphicsAfterExpiry.draw.fillCircle).not.toHaveBeenCalled()
})

it('breaks the anchor across pause and rematch and throttles Low graphics smoke', () => {
  const effects = new NearbyTireEffects('low')
  effects.advance([frame(1, 0, 100)], 8, true)
  expect(effects.advance([frame(1, 12, 220)], 16, true)).toHaveLength(0)
  expect(effects.advance([frame(1, 24, 340)], 24, true)).toHaveLength(1)
  effects.advance([frame(1, 30, 460)], 24, false)
  expect(effects.advance([frame(1, 32, 580)], 26, true)).toHaveLength(0)
  expect(effects.advance([frame(1, 0, 20)], 0, true)).toHaveLength(0)
  const rematch = graphics()
  effects.draw(rematch.layer, { raised: false, marks: 64, smoke: 12 })
  expect(rematch.draw.lineBetween).not.toHaveBeenCalled()
  expect(rematch.draw.fillCircle).not.toHaveBeenCalled()
})

it('keeps the two existing tire colors for a finish or Neon trial and only replaces a selected tire effect', () => {
  const equipped = { car: 'blue', streaks: 'gold', smoke: 'violet' } as const
  const owned = playerTireColors('player', equipped)
  expect(playerTireColors('player', equipped, { car: 'blue' })).toEqual(owned)
  expect(playerTireColors('player', equipped, { car: 'blue', smoke: 'lime' })).toEqual({
    vehicleId: 'player', streaks: color(PAINT_COLORS.gold.swatch), smoke: color(PAINT_COLORS.lime.swatch),
  })
})

it('keeps unseen nearby bridge streaks available when the camera catches up', () => {
  const effects = new NearbyTireEffects('medium')
  effects.advance([frame(1, 0, 100, true)], 1, true)
  effects.advance([frame(1, 21, 220, true)], 9, true)
  const { layer, draw } = graphics()
  const budget = { raised: true, marks: 64, smoke: 0 }
  effects.draw(layer, { ...budget, viewport: { left: 500, right: 600, top: -50, bottom: 50 } })
  expect(draw.lineBetween).not.toHaveBeenCalled()
  effects.draw(layer, { ...budget, viewport: { left: -50, right: 50, top: -50, bottom: 50 } })
  expect(draw.lineBetween).toHaveBeenCalledTimes(2)
})
