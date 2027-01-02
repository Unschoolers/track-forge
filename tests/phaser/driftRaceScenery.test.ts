import Phaser from 'phaser'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createDriftCourse } from '@/domain/race/driftCourse'
import { driftTrack, sprint } from '@/domain/race/driftLayouts'
import { activeTexturePaint } from '@/domain/track/environmentAppearance'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import type { TexturePaint } from '@/domain/track/texturePaint'
import { createDriftParking } from '@/phaser/rendering/driftGround'
import { createDriftRaceGround } from '@/phaser/rendering/raceScenery'

const art = vi.hoisted(() => ({
  parking: { render: vi.fn(), destroy: vi.fn() },
  paint: { render: vi.fn(), destroy: vi.fn() },
  standard: { render: vi.fn(), destroy: vi.fn() },
  markings: { setCourse: vi.fn(), render: vi.fn(), destroy: vi.fn() },
}))

vi.mock('phaser', () => ({ default: { Scene: class {} } }))
vi.mock('@/phaser/rendering/driftGround', () => ({ createDriftParking: vi.fn(() => art.parking) }))
vi.mock('@/phaser/rendering/groundPaintRenderer', () => ({
  GroundPaintRenderer: class { render = art.paint.render; destroy = art.paint.destroy },
}))
vi.mock('@/phaser/rendering/environmentRenderer', () => ({
  GroundTextureRenderer: class { render = art.standard.render; destroy = art.standard.destroy },
}))
vi.mock('@/phaser/rendering/driftMarkings', () => ({
  DriftMarkings: class { setCourse = art.markings.setCourse; render = art.markings.render; destroy = art.markings.destroy },
}))

const track = driftTrack(sprint)
const { path } = buildTrackGeometry(track)
const course = createDriftCourse(path, sprint.laps)
const paint: TexturePaint = [{ x: 0, y: 0, data: 'P'.repeat(1024) }]
const view = { centerX: 160, centerY: 90, width: 320, height: 180, zoom: 1, rotation: .3 }

describe('Drift race ground', () => {
  beforeEach(() => vi.clearAllMocks())

  it('renders cones on the parking lot without creating ground paint or a themed atlas', () => {
    const placeCone = vi.fn()
    const ground = createDriftRaceGround(new Phaser.Scene(), track, path, course, { placeCone })
    ground.render(view, false, 'cityscape', false, activeTexturePaint(track))
    expect(art.parking.render).toHaveBeenCalledExactlyOnceWith(view, false)
    expect(art.paint.render).not.toHaveBeenCalled()
    expect(art.standard.render).not.toHaveBeenCalled()
    expect(art.markings.setCourse).toHaveBeenCalledExactlyOnceWith(path, { gates: [course.gates[0], course.gates.at(-1)] }, placeCone)
    expect(art.markings.render).toHaveBeenCalledWith(view)
    ground.destroy()
    expect(art.parking.destroy).toHaveBeenCalledOnce()
    expect(art.paint.destroy).not.toHaveBeenCalled()
    expect(art.markings.destroy).toHaveBeenCalledOnce()
  })

  it('draws Cityscape texture paint over the existing parking surface', () => {
    const city = { ...track, cityscapeAppearance: { texturePaint: paint } }
    const ground = createDriftRaceGround(new Phaser.Scene(), city, path, course)
    ground.render(view, false, 'cityscape', false, activeTexturePaint(city))
    expect(art.parking.render).toHaveBeenCalledBefore(art.paint.render)
    expect(art.paint.render).toHaveBeenCalledExactlyOnceWith(view, paint, false, 'cityscape')
    expect(art.markings.render).toHaveBeenCalledAfter(art.paint.render)
    expect(art.standard.render).not.toHaveBeenCalled()
    ground.destroy()
    expect(art.paint.destroy).toHaveBeenCalledOnce()
  })

  it('uses wet parking art and night lighting without losing the cones', () => {
    const city = { ...track, cityscapeAppearance: { texturePaint: paint } }
    const scene = new Phaser.Scene()
    const ground = createDriftRaceGround(scene, city, path, course, { surface: 'wet' })
    ground.render(view, true, 'cityscape', false, activeTexturePaint(city))
    expect(createDriftParking).toHaveBeenCalledExactlyOnceWith(scene, true)
    expect(art.parking.render).toHaveBeenCalledExactlyOnceWith(view, true)
    expect(art.paint.render).toHaveBeenCalledExactlyOnceWith(view, paint, true, 'cityscape')
    expect(art.markings.render).toHaveBeenCalledAfter(art.paint.render)
    expect(art.standard.render).not.toHaveBeenCalled()
    ground.destroy()
  })

  it('uses the snow-covered environment renderer while keeping the cone route', () => {
    const ground = createDriftRaceGround(new Phaser.Scene(), track, path, course, { surface: 'snow' })
    ground.render(view, false, 'cityscape', false, activeTexturePaint(track))
    expect(createDriftParking).not.toHaveBeenCalled()
    expect(art.standard.render).toHaveBeenCalledExactlyOnceWith(view, false, 'cityscape', false, activeTexturePaint(track))
    expect(art.markings.render).toHaveBeenCalledWith(view)
    ground.destroy()
    expect(art.standard.destroy).toHaveBeenCalledOnce()
  })

  it('uses the active non-Cityscape material and preserves the cone route', () => {
    const meadow = { ...track, environmentId: 'grass' as const, texturePaint: paint, cityscapeAppearance: { texturePaint: [] } }
    const ground = createDriftRaceGround(new Phaser.Scene(), meadow, path, course)
    ground.render(view, false, 'grass', true, activeTexturePaint(meadow))
    expect(art.standard.render).toHaveBeenCalledExactlyOnceWith(view, false, 'grass', true, paint)
    expect(art.parking.render).not.toHaveBeenCalled()
    expect(art.markings.render).toHaveBeenCalledWith(view)
    ground.destroy()
    expect(art.standard.destroy).toHaveBeenCalledOnce()
  })
})
