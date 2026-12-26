import { describe, expect, it } from 'vitest'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { CAR_SPECS } from '@/domain/config'
import { correctionBrakePressure, racingPavementAllowance, safeEntrySpeedAhead, sweepingPavementAllowance } from '@/domain/race/ai/cornerSpeed'

const path = buildRoadPath([
  { x: 0, y: 0, surface: 'street', curve: 'corner' },
  { x: 500, y: 0, surface: 'street', curve: 'corner' },
  { x: 500, y: 400, surface: 'street', curve: 'corner' },
  { x: 0, y: 400, surface: 'street', curve: 'corner' },
  { x: 0, y: 0, surface: 'street', curve: 'corner' },
], EMPTY_TERRAIN)

describe('AI approach speed planning', () => {
  it('allows boosted straight speed but anticipates distant bends without raising apex speed', () => {
    const long = buildRoadPath([
      { x: 0, y: 0, surface: 'street', curve: 'corner' },
      { x: 3600, y: 0, surface: 'street', curve: 'corner' },
      { x: 3600, y: 1000, surface: 'street', curve: 'corner' },
      { x: 0, y: 1000, surface: 'street', curve: 'corner' },
      { x: 0, y: 0, surface: 'street', curve: 'corner' },
    ], EMPTY_TERRAIN)
    const options = { car: CAR_SPECS.blue, carId: 'blue' as const, useSharpBendSafety: true }
    const plan = (distance: number, multiplier: number) => safeEntrySpeedAhead(
      long, long.points.findIndex(point => point.distance >= distance), false, 1,
      { ...options, straightSpeedMultiplier: multiplier },
    )
    expect(plan(400, 1.5)).toBeGreaterThan(plan(400, 1))
    expect(plan(2900, 1.5)).toBeLessThan(plan(400, 1.5))
    expect(plan(3590, 1.5)).toBeLessThanOrEqual(plan(3590, 1) + 1)
  })

  it('uses finer surface-specific brake corrections without limiting full service brakes', () => {
    const red = CAR_SPECS.red
    const light = correctionBrakePressure(red, 'street', 0.25)
    expect(light).toBeGreaterThanOrEqual(0.25 / 1.5)
    expect(light).toBeLessThan(0.25)
    expect(correctionBrakePressure(red, 'street', 0)).toBe(0)
    expect(correctionBrakePressure(red, 'street', 1)).toBeCloseTo(1, 12)
    expect(correctionBrakePressure(red, 'ice', 0.25)).toBeLessThan(light)
    expect(correctionBrakePressure(red, 'ice', 1)).toBeCloseTo(1, 12)
    for (const car of ['red', 'blue', 'green', 'yellow'] as const) {
      for (const surface of ['street', 'dirt', 'ice', 'grass'] as const) {
        const boostedPavement = surface === 'street' && (car === 'red' || car === 'blue')
        if (surface === 'ice' || boostedPavement) {
          expect(correctionBrakePressure(CAR_SPECS[car], surface, 0.25)).toBeLessThan(0.25)
          expect(correctionBrakePressure(CAR_SPECS[car], surface, 1)).toBeCloseTo(1, 12)
          continue
        }
        expect(correctionBrakePressure(CAR_SPECS[car], surface, 0.25)).toBe(0.25)
      }
    }
  })


  it('allows more pace on open pavement and backs off for sharp corners', () => {
    const straight = path.points.findIndex((point) => point.distance > 80)
    const approach = path.points.findIndex((point) => point.distance > 460)
    expect(sweepingPavementAllowance(path, straight, false)).toBe(1)
    expect(sweepingPavementAllowance(path, approach, false)).toBe(0)
    expect(sweepingPavementAllowance(path, straight, true)).toBe(0)
    expect(racingPavementAllowance(path, straight, false)).toBe(0)
    expect(racingPavementAllowance(path, approach, false)).toBe(0)
  })

  it('backs off at loose-surface transitions in both directions', () => {
    const straight = buildRoadPath([
      { x: 0, y: 0, surface: 'street' },
      { x: 1400, y: 0, surface: 'street' },
    ], EMPTY_TERRAIN, undefined, 'point-to-point')
    const index = straight.points.findIndex((point) => point.distance > 700)
    const mixed = {
      ...straight,
      points: straight.points.map((point, i) => i === index + 18 || i === index - 18
        ? { ...point, surface: 'dirt' as const } : point),
    }
    expect(sweepingPavementAllowance(straight, index, false)).toBe(1)
    expect(sweepingPavementAllowance(straight, index, true)).toBe(1)
    expect(sweepingPavementAllowance(mixed, index, false)).toBe(0)
    expect(sweepingPavementAllowance(mixed, index, true)).toBe(0)
    expect(racingPavementAllowance(straight, index, false)).toBe(1)
    expect(racingPavementAllowance(straight, index, true)).toBe(1)
    expect(racingPavementAllowance(mixed, index, false)).toBe(0)
    expect(racingPavementAllowance(mixed, index, true)).toBe(0)
  })

  it('slows for a bend ahead instead of waiting for the target to enter the corner', () => {
    const straight = path.points.findIndex((point) => point.distance > 80 && point.distance < 120)
    const approach = path.points.findIndex((point) => point.distance > 355 && point.distance < 365)
    expect(straight).toBeGreaterThan(0)
    expect(approach).toBeGreaterThan(0)
    const early = safeEntrySpeedAhead(path, straight, false, 1)
    const late = safeEntrySpeedAhead(path, approach, false, 1)
    expect(late).toBeLessThan(225)
    expect(late).toBeLessThan(early)
  })
  it('uses car and surface capability for straight and bend approach speeds', () => {
    const straight = path.points.findIndex((point) => point.distance > 80)
    const approach = path.points.findIndex((point) => point.distance > 355)
    const ice = { ...path, points: path.points.map((point) => ({ ...point, surface: 'ice' as const })) }
    expect(safeEntrySpeedAhead(path, straight, false, 0.74, { car: CAR_SPECS.red, pace: 1 })).toBeGreaterThan(243)
    expect(safeEntrySpeedAhead(ice, approach, false, 1, { car: CAR_SPECS.blue, pace: 1 }))
      .toBeLessThan(safeEntrySpeedAhead(path, approach, false, 1, { car: CAR_SPECS.blue, pace: 1 }))
  })
  it('rewards Green agility only where the actual surface provides traction', () => {
    const approach = path.points.findIndex(point => point.distance > 355)
    const lessAgileGreen = {
      ...CAR_SPECS.green,
      steer: CAR_SPECS.blue.steer,
      yawInertia: CAR_SPECS.blue.yawInertia,
    }
    const dirt = {
      ...path,
      points: path.points.map(point => ({ ...point, surface: 'dirt' as const })),
    }
    const ice = {
      ...path,
      points: path.points.map(point => ({ ...point, surface: 'ice' as const })),
    }
    const fullGrip = safeEntrySpeedAhead(
      path,
      approach,
      false,
      0.51,
      { car: CAR_SPECS.green, pace: 1, carId: 'green', useSharpBendSafety: true },
    )
    const slowTurning = safeEntrySpeedAhead(
      path,
      approach,
      false,
      0.51,
      { car: lessAgileGreen, pace: 1, carId: 'green', useSharpBendSafety: true },
    )
    expect(fullGrip).toBeGreaterThan(slowTurning)

    const dirtNimble = safeEntrySpeedAhead(
      dirt,
      approach,
      false,
      0.51,
      { car: CAR_SPECS.green, pace: 1, carId: 'green', useSharpBendSafety: true },
    )
    const dirtSlow = safeEntrySpeedAhead(
      dirt,
      approach,
      false,
      0.51,
      { car: lessAgileGreen, pace: 1, carId: 'green', useSharpBendSafety: true },
    )
    expect(dirtNimble).toBeGreaterThan(dirtSlow)

    const iceNimble = safeEntrySpeedAhead(
      ice,
      approach,
      false,
      0.51,
      { car: CAR_SPECS.green, pace: 1, carId: 'green', useSharpBendSafety: true },
    )
    const iceSlow = safeEntrySpeedAhead(
      ice,
      approach,
      false,
      0.51,
      { car: lessAgileGreen, pace: 1, carId: 'green', useSharpBendSafety: true },
    )
    // No extra corner aggression in ice's genuinely low traction.
    expect(iceNimble).toBeCloseTo(iceSlow, 4)
  })

  it('budgets for the heavy Yellow chassis yaw response instead of treating grip as instant steering', () => {
    const approach = path.points.findIndex(point => point.distance > 355)
    const stock = safeEntrySpeedAhead(path, approach, false, 0.74, { car: CAR_SPECS.yellow, pace: 1, carId: 'yellow' })
    const nimbleVersion = {
      ...CAR_SPECS.yellow,
      steer: CAR_SPECS.green.steer,
      yawInertia: CAR_SPECS.green.yawInertia,
    }
    const agile = safeEntrySpeedAhead(path, approach, false, 0.74, { car: nimbleVersion, pace: 1, carId: 'yellow' })
    // The matched tire/brake package still needs at least 2% more corner reserve.
    expect(stock).toBeLessThan(agile * 0.98)
  })

  it('applies the sharp-bend safety floor only when requested', () => {
    const approach = path.points.findIndex((point) => point.distance > 355)
    const normal = safeEntrySpeedAhead(path, approach, false, 0.1, { car: CAR_SPECS.blue, pace: 1, carId: 'blue' })
    const hard = safeEntrySpeedAhead(path, approach, false, 0.1, { car: CAR_SPECS.blue, pace: 1, carId: 'blue', useSharpBendSafety: true })
    expect(hard).toBeLessThan(normal)
  })
  it('starts braking earlier for an icy hairpin beyond the dry-road preview', () => {
    const controls = [
      { x: 0, y: 0, surface: 'street' as const, curve: 'corner' as const },
      { x: 900, y: 0, surface: 'ice' as const, curve: 'corner' as const },
      { x: 900, y: 600, surface: 'ice' as const, curve: 'corner' as const },
    ]
    const icy = buildRoadPath(controls, EMPTY_TERRAIN, undefined, 'point-to-point')
    const pavement = buildRoadPath(controls.map(point => ({ ...point, surface: 'street' as const })),
      EMPTY_TERRAIN, undefined, 'point-to-point')
    const approach = icy.points.findIndex(point => point.distance >= 120)
    const iceSpeed = safeEntrySpeedAhead(
      icy,
      approach,
      false,
      0.75,
      { car: CAR_SPECS.red, pace: 1, carId: 'red' },
    )
    const streetSpeed = safeEntrySpeedAhead(
      pavement,
      approach,
      false,
      0.75,
      { car: CAR_SPECS.red, pace: 1, carId: 'red' },
    )
    expect(iceSpeed).toBeLessThan(streetSpeed * 0.9)
    expect(iceSpeed).toBeGreaterThan(70)
  })

  it('reserves ice apex speed only for automatic corner planning', () => {
    const approach = path.points.findIndex(point => point.distance > 355)
    const ice = { ...path, points: path.points.map(point => ({ ...point, surface: 'ice' as const })) }
    const plan = (road: typeof path, automatic: boolean, scale: number) =>
      safeEntrySpeedAhead(road, approach, false, 0.74, { car: CAR_SPECS.red, pace: 1, carId: 'red', useSharpBendSafety: true, fastCorners: false, useAutomaticCornerPlanning: automatic, iceApexPaceScale: scale })
    expect(plan(ice, true, 0.72)).toBeLessThan(plan(ice, true, 1))
    expect(plan(path, true, 0.72)).toBe(plan(path, true, 1))
    expect(plan(ice, false, 0.72)).toBe(plan(ice, false, 1))
  })

  it('uses physical travel direction and wraps a closed lap in reverse', () => {
    const nearStart = path.points.findIndex((point) => point.distance > 20)
    const nearEnd = path.points.findIndex((point) => point.distance > path.totalLength - 30)
    const forward = safeEntrySpeedAhead(path, nearEnd, false, 1)
    const reverse = safeEntrySpeedAhead(path, nearStart, true, 1)
    expect(Number.isFinite(forward)).toBe(true)
    expect(Number.isFinite(reverse)).toBe(true)
    expect(forward).toBeGreaterThanOrEqual(70)
    expect(reverse).toBeGreaterThanOrEqual(70)
    expect(forward).toBeLessThanOrEqual(225)
    expect(reverse).toBeLessThanOrEqual(225)
  })
})
