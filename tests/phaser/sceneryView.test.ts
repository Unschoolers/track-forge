// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import type { SceneryProp } from '@/domain/track/trackEnvironment'
import { DIRECTIONAL_PROP_KINDS, SCENERY_VARIANTS } from '@/domain/track/sceneryTransform'
import { sceneryPropSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { propOrientation } from '@/presentation/environments/sceneryOrientation'
import { SceneryView } from '@/presentation/environments/sceneryView'
import { buildSceneryRenderPlan } from '@/presentation/environments/sceneryPresentation'

const shelter: SceneryProp = { kind: 'city-bus-stop', x: 25, y: -30, facing: 'south', variant: 1, scale: 1.1 }
const toy: SceneryProp = { ...shelter, kind: 'kids-blocks' }
const legacy: SceneryProp = { kind: 'city-bus-stop', x: 0, y: 0, rotation: 180, variant: 3 }
const degrees = (angle: number) => angle * Math.PI / 180

describe('directional scenery views', () => {
  it.each([1, -1])('holds the current direction around a diagonal when turning with sign %i', sign => {
    const view = new SceneryView()
    const props = [toy]
    const start = view.project(props, 0)
    expect(view.project(props, degrees(48 * sign))).toBe(start)

    const turned = view.project(props, degrees(51 * sign))
    expect(turned[0]?.facing).toBe(sign > 0 ? 'west' : 'east')
    expect(view.project(props, degrees(41 * sign))).toBe(turned)
    expect(view.project(props, degrees(39 * sign))).toBe(start)
  })

  it('projects elevation facings clockwise and preserves world-facing roofs', () => {
    const view = new SceneryView()
    const westToy: SceneryProp = { ...toy, facing: 'west', x: 50, variant: 4 }
    const tower: SceneryProp = { kind: 'city-building', x: -25, y: 30, facing: 'west' }
    const props = [toy, westToy, legacy, tower]

    expect(view.project(props, 0)).toBe(props)

    const clockwise = view.project(props, Math.PI / 2)
    expect(clockwise[0]).toEqual({ ...toy, facing: 'west' })
    expect(clockwise[1]).toEqual({ ...westToy, facing: 'north' })
    expect(clockwise[2]).toBe(legacy)
    expect(clockwise[3]).toBe(tower)
    expect(view.project(props, degrees(450))).toBe(clockwise)

    const counterclockwise = view.project(props, -Math.PI / 2)
    expect(counterclockwise[0]).toEqual({ ...toy, facing: 'east' })
    expect(counterclockwise[1]).toEqual({ ...westToy, facing: 'south' })
    expect(counterclockwise[3]).toBe(tower)
    expect(view.project(props, Math.PI / 2)).toBe(clockwise)
    expect(props[0]?.facing).toBe('south')
    expect(props[1]?.facing).toBe('west')
  })

  it.each(DIRECTIONAL_PROP_KINDS.filter(kind => kind.startsWith('kids-')))('keeps %s upright with the selected look through a full orbit', kind => {
    const view = new SceneryView()
    const distinct = kind === 'kids-blocks'
    for (const variant of SCENERY_VARIANTS) {
      const props = [{ ...shelter, kind, variant }]
      const frames = kind === 'kids-blocks' && variant === 3
        ? ['kids-blocks-east-3', 'kids-blocks-3', 'kids-blocks-side-3', 'kids-blocks-rear-3']
        : [variant === 1 ? kind : `${kind}-${variant}`, `${kind}-side-${variant}`, `${kind}-rear-${variant}`,
        `${kind}-${distinct ? 'east' : 'side'}-${variant}`]
      for (const [turn, frame] of frames.entries()) {
        const prop = view.project(props, turn * Math.PI / 2)[0]
        if (!prop) throw new Error('Missing projected prop')
        const actual = sceneryPropSpriteKind(prop)
        expect(actual).toBe(frame)
        expect(propOrientation(prop, actual)).toEqual({ upright: true, rotation: 0, mirrored: !distinct && turn === 3 })
      }
    }
  })

  it('keeps blocks facing west when flipped', () => {
    const kind = 'kids-blocks'
    const prop = { ...shelter, kind, facing: 'west', rotation: 180 } as const
    const frame = sceneryPropSpriteKind(prop)
    expect(frame).toBe(`${kind}-east-1`)
    expect(propOrientation(prop, frame)).toMatchObject({ upright: true, mirrored: true })
  })

  it('takes a changed collection at the same heading and passes a legacy collection through', () => {
    const view = new SceneryView()
    const legacyProps = [legacy]
    const heading = Math.PI / 2
    expect(view.project(legacyProps, heading)).toBe(legacyProps)

    const first = view.project([toy], heading)
    const updated = view.project([{ ...toy, variant: 2 }], heading)

    expect(first[0]).toMatchObject({ facing: 'west', variant: 1 })
    expect(updated[0]).toMatchObject({ facing: 'west', variant: 2 })
    expect(view.project(legacyProps, -heading)).toBe(legacyProps)
  })

  it.each(['day', 'night'] as const)('uses world-aligned Cityscape prop frames in the %s render plan', lighting => {
    const view = new SceneryView()
    const props: readonly SceneryProp[] = [
      { kind: 'city-house', x: 25, y: -30, facing: 'west', variant: 4, rotation: 25 },
      { kind: 'city-building', x: 65, y: 0, facing: 'east', variant: 2, rotation: 135 },
      { kind: 'city-house', x: 0, y: 0, variant: 3, rotation: 180 },
      { ...shelter, facing: 'north', rotation: 15 },
      { kind: 'city-trash-bin', variant: 2, x: 0, y: 38, facing: 'east', rotation: 90 },
      legacy,
    ]
    const bitmap = document.createElement('canvas')
    const resolveBitmap = vi.fn((_frame: string, _night: boolean) => bitmap)
    const bounds = { left: -150, top: -150, right: 150, bottom: 150 }

    for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      resolveBitmap.mockClear()
      expect(view.project(props, heading)).toBe(props)
      expect(view.hasDirections).toBe(false)
      const plan = buildSceneryRenderPlan('cityscape', props, lighting, { bounds, resolveBitmap })
      expect(plan.sprites).toMatchObject([
        { frame: 'city-house-4', upright: false, mirrored: false, rotation: degrees(115) },
        { frame: 'city-building-2', upright: false, mirrored: false, rotation: degrees(45) },
        { frame: 'city-house-3', upright: false, mirrored: false, rotation: degrees(180) },
        { frame: 'city-bus-stop', upright: false, mirrored: false, rotation: degrees(195) },
        { frame: 'city-trash-bin-2', upright: false, mirrored: false, rotation: 0 },
        { frame: 'city-bus-stop-3', upright: false, mirrored: false, rotation: degrees(180) },
      ])
      expect(resolveBitmap.mock.calls).toEqual([
        ['city-house-4', lighting === 'night'],
        ['city-building-2', lighting === 'night'],
        ['city-house-3', lighting === 'night'],
        ['city-bus-stop', lighting === 'night'],
        ['city-trash-bin-2', lighting === 'night'],
        ['city-bus-stop-3', lighting === 'night'],
      ])
    }
  })

  it('puts graded night light at the world-facing entrances for roofs and shelters', () => {
    const view = new SceneryView()
    const props: readonly SceneryProp[] = [
      { kind: 'city-house', variant: 1, x: -85, y: -15, facing: 'south' },
      { kind: 'city-building', variant: 1, x: 0, y: -15, facing: 'south', rotation: 180 },
      { ...shelter, x: 85, y: -15, facing: 'west', rotation: 180 },
      { kind: 'city-trash-bin', variant: 1, x: 115, y: -15 },
    ]
    const bitmap = document.createElement('canvas')
    const bounds = { left: -250, top: -250, right: 250, bottom: 250 }
    const options = { bounds, resolveBitmap: () => bitmap, includeContactShadows: false }
    const ground = (heading: number) => buildSceneryRenderPlan('cityscape', view.project(props, heading), 'night', options).primitives
    const lights = ground(0)
    expect(ground(Math.PI / 2)).toEqual(lights)
    expect(lights).toHaveLength(12)
    const fixtures = [
      { center: { x: -85, y: 14.9 }, color: 0xffa758, angle: 0 },
      { center: { x: 0, y: -51.54 }, color: 0x77dce9, angle: Math.PI },
      { center: { x: 106.56, y: -15 }, color: 0xffd171, angle: 3 * Math.PI / 2 },
    ]
    for (const [index, { center, color, angle }] of fixtures.entries()) {
      const pool = lights.slice(index * 4, (index + 1) * 4)
      expect(pool.map(shape => shape.alpha)).toEqual([.045, .065, .09, .13])
      for (const shape of pool) {
        if (shape.kind !== 'ellipse') throw new Error('Expected entrance pool ellipse')
        expect(shape).toMatchObject({ color, rotation: angle })
        expect(shape.x).toBeCloseTo(center.x)
        expect(shape.y).toBeCloseTo(center.y)
      }
    }
  })

  it('projects ground shadows southeast and further for towers in the flyover', () => {
    const bounds = { left: -150, top: -150, right: 150, bottom: 150 }
    const bitmap = document.createElement('canvas')
    const props: readonly SceneryProp[] = [
      { kind: 'city-house', x: 0, y: 0, facing: 'east' },
      { kind: 'city-building', x: 0, y: 0, rotation: 45 },
      shelter,
    ]
    const options = { bounds, resolveBitmap: () => bitmap, includeContactShadows: false }
    const race = buildSceneryRenderPlan('cityscape', props, 'day', options)
    const flyover = buildSceneryRenderPlan('cityscape', props, 'day', { ...options, includeRoofShadows: true })
    expect(race.primitives).toHaveLength(0)
    expect(flyover.primitives).toHaveLength(3)
    expect(flyover.primitives[2]).toMatchObject({ kind: 'ellipse', rotation: 0 })
    const [house, tower] = flyover.primitives
    if (house?.kind !== 'ellipse' || tower?.kind !== 'ellipse') throw new Error('Expected roof shadow ellipses')
    expect(house.x).toBeGreaterThan(0)
    expect(house.y).toBeGreaterThan(0)
    expect(tower.x).toBeGreaterThan(house.x)
    expect(tower.y).toBeGreaterThan(house.y)
    expect(house.rotation).toBe(3 * Math.PI / 2)
    expect(tower.rotation).toBe(Math.PI / 4)
  })
})
