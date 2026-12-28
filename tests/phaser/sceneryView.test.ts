// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import type { SceneryProp } from '@/domain/track/trackEnvironment'
import { DIRECTIONAL_PROP_KINDS, SCENERY_VARIANTS } from '@/domain/track/sceneryTransform'
import { sceneryPropSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { propOrientation } from '@/presentation/environments/sceneryOrientation'
import { SceneryView } from '@/presentation/environments/sceneryView'
import { buildSceneryRenderPlan } from '@/presentation/environments/sceneryPresentation'

const house: SceneryProp = { kind: 'city-house', x: 25, y: -30, facing: 'south', variant: 1, scale: 1.1 }
const legacy: SceneryProp = { kind: 'city-house', x: 0, y: 0, rotation: 180, variant: 3 }
const degrees = (angle: number) => angle * Math.PI / 180

describe('directional scenery views', () => {
  it.each([1, -1])('holds the current direction around a diagonal when turning with sign %i', sign => {
    const view = new SceneryView()
    const props = [house]
    const start = view.project(props, 0)
    expect(view.project(props, degrees(48 * sign))).toBe(start)

    const turned = view.project(props, degrees(51 * sign))
    expect(turned[0]?.facing).toBe(sign > 0 ? 'west' : 'east')
    expect(view.project(props, degrees(41 * sign))).toBe(turned)
    expect(view.project(props, degrees(39 * sign))).toBe(start)
  })

  it('projects authored map directions clockwise and preserves each prop', () => {
    const view = new SceneryView()
    const westHouse: SceneryProp = { ...house, facing: 'west', x: 50, variant: 4 }
    const tower: SceneryProp = { kind: 'city-building', x: -25, y: 30 }
    const props = [house, westHouse, legacy, tower]

    expect(view.project(props, 0)).toBe(props)

    const clockwise = view.project(props, Math.PI / 2)
    expect(clockwise[0]).toEqual({ ...house, facing: 'west' })
    expect(clockwise[1]).toEqual({ ...westHouse, facing: 'north' })
    expect(clockwise[2]).toBe(legacy)
    expect(clockwise[3]).toBe(tower)
    expect(view.project(props, degrees(450))).toBe(clockwise)

    const counterclockwise = view.project(props, -Math.PI / 2)
    expect(counterclockwise[0]).toEqual({ ...house, facing: 'east' })
    expect(counterclockwise[1]).toEqual({ ...westHouse, facing: 'south' })
    expect(view.project(props, Math.PI / 2)).toBe(clockwise)
    expect(props[0]?.facing).toBe('south')
    expect(props[1]?.facing).toBe('west')
  })

  it.each(DIRECTIONAL_PROP_KINDS)('keeps %s upright with the selected look through a full orbit', kind => {
    const view = new SceneryView()
    const distinct = ['city-house', 'city-bus-stop', 'city-building', 'kids-blocks'].includes(kind)
    for (const variant of SCENERY_VARIANTS) {
      const props = [{ ...house, kind, variant }]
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

  it.each(['city-house', 'city-bus-stop', 'city-building', 'kids-blocks'] as const)('keeps %s facing west when flipped', kind => {
    const prop = { ...house, kind, facing: 'west', rotation: 180 } as const
    const frame = sceneryPropSpriteKind(prop)
    expect(frame).toBe(`${kind}-east-1`)
    expect(propOrientation(prop, frame)).toMatchObject({ upright: true, mirrored: true })
  })

  it('takes a changed collection at the same heading and passes a legacy collection through', () => {
    const view = new SceneryView()
    const legacyProps = [legacy]
    const heading = Math.PI / 2
    expect(view.project(legacyProps, heading)).toBe(legacyProps)

    const first = view.project([house], heading)
    const updated = view.project([{ ...house, variant: 2 }], heading)

    expect(first[0]).toMatchObject({ facing: 'west', variant: 1 })
    expect(updated[0]).toMatchObject({ facing: 'west', variant: 2 })
    expect(view.project(legacyProps, -heading)).toBe(legacyProps)
  })

  it.each(['day', 'night'] as const)('uses the projected house frame and mirroring in the %s render plan', lighting => {
    const view = new SceneryView()
    const props: readonly SceneryProp[] = [house, { ...house, x: 65, variant: 4 }, legacy]
    const bitmap = document.createElement('canvas')
    const resolveBitmap = vi.fn(() => bitmap)
    const bounds = { left: -150, top: -150, right: 150, bottom: 150 }
    const views = [
      { heading: 0, first: 'city-house', fourth: 'city-house-4', mirrored: false },
      { heading: Math.PI / 2, first: 'city-house-side-1', fourth: 'city-house-side-4', mirrored: false },
      { heading: Math.PI, first: 'city-house-rear-1', fourth: 'city-house-rear-4', mirrored: false },
      { heading: -Math.PI / 2, first: 'city-house-east-1', fourth: 'city-house-east-4', mirrored: false },
    ]

    for (const { heading, first, fourth, mirrored } of views) {
      resolveBitmap.mockClear()
      const projected = view.project(props, heading)
      const plan = buildSceneryRenderPlan('cityscape', projected, lighting, { bounds, resolveBitmap })
      expect(plan.sprites).toMatchObject([
        { frame: first, upright: true, mirrored, rotation: 0 },
        { frame: fourth, upright: true, mirrored, rotation: 0 },
        { frame: 'city-house-3', upright: true, mirrored: true, rotation: 0 },
      ])
      expect(resolveBitmap).toHaveBeenNthCalledWith(1, first, lighting === 'night')
      expect(resolveBitmap).toHaveBeenNthCalledWith(2, fourth, lighting === 'night')
    }
  })
})
