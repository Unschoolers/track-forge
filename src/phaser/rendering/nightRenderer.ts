import { drawVehicleFixtures } from './vehicleLightRenderer'
import type Phaser from 'phaser'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import type { VehicleLightTransform } from '@/phaser/rendering/vehicleRenderer'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { buildLampPosts, renderLampPosts, buildLampLights, LAMP_LIGHT_PROFILE, type LampLight, type LampPost } from '@/phaser/rendering/lampPostRenderer'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { chunkRaceLampPosts, chunkSpatialItems } from '@/phaser/rendering/raceTerrainChunks'
import { getNightHeadlightBeam, NIGHT_HEADLIGHT, NIGHT_LIGHTING } from '@/presentation/nightLighting'
import { buildHeadlightMesh, RACE_BEAM_SCALE, type HeadlightBlocker, type HeadlightMesh } from './headlightOcclusion'

// Race uses additive blending; keep its exposure below the flyover's normal
// alpha compositing without changing the shared headlight texture.
const RACE_BEAM_ALPHA = 0.62

const NIGHT_BEAM_KEY = 'trackforge-headlight-beam-v3'

/**
 * One cached, soft beam texture per visible vehicle. The texture is shared with
 * the pre-race flyover; moving an image is cheaper than submitting translucent
 * overlapping triangles every frame.
 */
export class NightBeamRenderer {
  private readonly beams: Phaser.GameObjects.Image[] = []
  private shadowBeam: Phaser.GameObjects.Mesh2D | undefined
  private readonly mesh: HeadlightMesh = { vertices: [], indices: [] }

  constructor(private readonly scene: Phaser.Scene, private readonly beamBlendMode: number) {}

  render(vehicles: readonly VehicleLightTransform[], playerIndex = -1, blockers: readonly HeadlightBlocker[] = []): void {
    if (vehicles.length > 0 && !this.scene.textures.exists(NIGHT_BEAM_KEY)) {
      this.scene.textures.addCanvas(NIGHT_BEAM_KEY, getNightHeadlightBeam())
    }

    this.shadowBeam?.setVisible(false)
    vehicles.forEach((vehicle, index) => {
      let beam = this.beams[index]
      if (!beam) {
        beam = this.scene.add.image(0, 0, NIGHT_BEAM_KEY)
          .setOrigin(0, 0.5)
          .setDepth(WORLD_RENDER_DEPTH.nightBeam)
          .setBlendMode(this.beamBlendMode)
          .setAlpha(RACE_BEAM_ALPHA)
          .setScale(RACE_BEAM_SCALE)
        this.beams.push(beam)
      }
      const frontX = (vehicle.headlights[0].x + vehicle.headlights[1].x) / 2
      const frontY = (vehicle.headlights[0].y + vehicle.headlights[1].y) / 2
      const x = frontX - Math.cos(vehicle.angle) * NIGHT_HEADLIGHT.sourceX * RACE_BEAM_SCALE
      const y = frontY - Math.sin(vehicle.angle) * NIGHT_HEADLIGHT.sourceX * RACE_BEAM_SCALE
      const clipped = index === playerIndex && blockers.length > 0 &&
        buildHeadlightMesh(this.mesh, { x, y }, vehicle.angle, blockers)
      if (clipped) {
        this.renderShadowBeam(x, y, vehicle.angle)
        beam.setVisible(false)
      } else {
        beam.setPosition(x, y).setRotation(vehicle.angle).setVisible(true)
      }
    })

    for (let index = vehicles.length; index < this.beams.length; index++) {
      this.beams[index]?.setVisible(false)
    }
  }

  private renderShadowBeam(x: number, y: number, angle: number): void {
    if (!this.shadowBeam) {
      this.shadowBeam = this.scene.add.mesh2d(x, y, NIGHT_BEAM_KEY, this.mesh.vertices, this.mesh.indices)
        .setDepth(WORLD_RENDER_DEPTH.nightBeam)
        .setBlendMode(this.beamBlendMode)
        .setAlpha(RACE_BEAM_ALPHA)
    }
    this.shadowBeam.vertices = this.mesh.vertices
    this.shadowBeam.indices = this.mesh.indices
    this.shadowBeam.setPosition(x, y).setRotation(angle).setVisible(true)
  }

  destroy(): void {
    this.shadowBeam?.destroy()
    this.shadowBeam = undefined
    for (const beam of this.beams) beam.destroy()
    this.beams.length = 0
  }
}

/** Pure viewport decision shared by all night lamp rendering paths. */
export function lampIntersectsViewport(
  lamp: Pick<LampLight, 'center' | 'radius'>,
  bounds?: WorldBounds,
): boolean {
  if (!bounds) return true
  return lamp.center.x + lamp.radius >= bounds.left &&
    lamp.center.x - lamp.radius <= bounds.right &&
    lamp.center.y + lamp.radius >= bounds.top &&
    lamp.center.y - lamp.radius <= bounds.bottom
}

const ROAD_GLOW = { radius: 1, stops: [[0, 2.4], [0.32, 1.65], [0.64, 0.62], [1, 0]] } as const
const FIXTURE_GLOW = { radius: 8, stops: [[0, 7], [0.14, 4.3], [0.32, 1.6], [0.65, 0.38], [1, 0]] } as const

const ROAD_RINGS = [{ radius: 1, alpha: 0.20 }, { radius: 0.66, alpha: 0.59 }, { radius: 0.36, alpha: 1.04 }] as const
const FIXTURE_RINGS = [{ radius: 6, alpha: 1.05 }, { radius: 2.8, alpha: 2.7 }] as const

function renderLampGlow(graphics: Phaser.GameObjects.Graphics, lamp: LampLight, profile: typeof NIGHT_LIGHTING[TrackEnvironmentId]): void {
  for (const ring of ROAD_RINGS) {
    graphics.fillStyle(profile.lampPool, lamp.intensity * ring.alpha)
    graphics.fillCircle(lamp.center.x, lamp.center.y, lamp.radius * ring.radius)
  }
  for (const ring of FIXTURE_RINGS) {
    graphics.fillStyle(profile.lampFixture, lamp.intensity * ring.alpha)
    graphics.fillCircle(lamp.fixture.x, lamp.fixture.y, ring.radius)
  }
}

const LAMP_ATLAS_KEY = 'trackforge-night-lamp-glow-v2'
const HALO_DENSITY = 2
const FIXTURE_SIZE = 52
const FIXTURE_EXTENT = FIXTURE_SIZE / 2
const HALO_FRAMES = [
  { name: 'road', x: 0, y: 0, size: 96, ...LAMP_LIGHT_PROFILE.road, glow: ROAD_GLOW },
  { name: 'bridge-road', x: 96, y: 0, size: 112, ...LAMP_LIGHT_PROFILE.bridge, glow: ROAD_GLOW },
  { name: 'fixture', x: 0, y: 112, size: 16, radius: 1, intensity: LAMP_LIGHT_PROFILE.road.intensity, glow: FIXTURE_GLOW },
  { name: 'bridge-fixture', x: 16, y: 112, size: 16, radius: 1, intensity: LAMP_LIGHT_PROFILE.bridge.intensity, glow: FIXTURE_GLOW },
] as const

/** A neutral radial atlas can be tinted per environment without new textures.
 * Transparent gutters keep filtering isolated. */
function registerLampAtlas(scene: Phaser.Scene): string {
  if (scene.textures.exists(LAMP_ATLAS_KEY)) return LAMP_ATLAS_KEY
  const canvas = document.createElement('canvas')
  canvas.width = 208 * HALO_DENSITY
  canvas.height = 128 * HALO_DENSITY
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not create night lamp atlas canvas')
  context.scale(HALO_DENSITY, HALO_DENSITY)
  for (const frame of HALO_FRAMES) {
    const x = frame.x + frame.size / 2, y = frame.y + frame.size / 2
    const radius = frame.radius * frame.glow.radius
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius)
    for (const [offset, exposure] of frame.glow.stops) {
      gradient.addColorStop(offset, `rgba(255, 255, 255, ${frame.intensity * exposure})`)
    }
    context.fillStyle = gradient
    context.fillRect(frame.x, frame.y, frame.size, frame.size)
  }
  const texture = scene.textures.addCanvas(LAMP_ATLAS_KEY, canvas)
  if (!texture) throw new Error('Could not register night lamp atlas')
  try {
    for (const frame of HALO_FRAMES) {
      if (!texture.add(frame.name, 0, frame.x * HALO_DENSITY, frame.y * HALO_DENSITY,
        frame.size * HALO_DENSITY, frame.size * HALO_DENSITY)) {
        throw new Error(`Could not register night lamp frame ${frame.name}`)
      }
    }
  } catch (error) {
    scene.textures.remove(LAMP_ATLAS_KEY)
    throw error
  }
  return LAMP_ATLAS_KEY
}

export interface NightLampBatch {
  readonly graphics: { readonly visible: boolean; setVisible(visible: boolean): unknown }
  readonly bounds: WorldBounds
}

/** WebGL path: two tightly fitted additive quads replace five vector circles.
 * Both use a single shared atlas; culling can hide a lamp independently, without
 * recreating artwork or inserting container/render-target boundaries. */
export function createNightLampSprites(
  scene: Phaser.Scene,
  lamps: readonly LampPost[],
  blendMode: number,
  environment: TrackEnvironmentId = 'grass',
): NightLampBatch[] {
  if (!lamps.length) return []
  const texture = registerLampAtlas(scene)
  const profile = NIGHT_LIGHTING[environment]
  return buildLampLights(lamps).map(lamp => {
    const prefix = lamp.bridge ? 'bridge-' : ''
    const roadSize = lamp.bridge ? 112 : 96
    const image = (x: number, y: number, frame: string, size: number) =>
      scene.add.image(x, y, texture, prefix + frame)
        .setOrigin(0.5).setDisplaySize(size, size)
        .setDepth(WORLD_RENDER_DEPTH.nightLight - 0.01).setBlendMode(blendMode)
    const road = image(lamp.center.x, lamp.center.y, 'road', roadSize).setTint(profile.lampPool)
    const fixture = image(lamp.fixture.x, lamp.fixture.y, 'fixture', FIXTURE_SIZE).setTint(profile.lampFixture)
    return {
      graphics: {
        get visible() { return road.visible },
        setVisible(visible: boolean) { road.setVisible(visible); fixture.setVisible(visible) },
      },
      bounds: {
        left: Math.min(lamp.center.x - roadSize / 2, lamp.fixture.x - FIXTURE_EXTENT),
        top: Math.min(lamp.center.y - roadSize / 2, lamp.fixture.y - FIXTURE_EXTENT),
        right: Math.max(lamp.center.x + roadSize / 2, lamp.fixture.x + FIXTURE_EXTENT),
        bottom: Math.max(lamp.center.y + roadSize / 2, lamp.fixture.y + FIXTURE_EXTENT),
      },
    }
  })
}

/** Build immutable additive lamp commands at scene creation, not on every frame.
 * Small ordered chunks keep offscreen glows out of the renderer. Both the
 * road halo and fixture radius contribute to the culling bounds.
 */
export function createNightLampGraphics(
  scene: Phaser.Scene,
  lamps: readonly LampPost[],
  blendMode: number,
  environment: TrackEnvironmentId = 'grass',
): { graphics: Phaser.GameObjects.Graphics; bounds: WorldBounds }[] {
  const lights = buildLampLights(lamps)
  const profile = NIGHT_LIGHTING[environment]
  return chunkSpatialItems(lights, ({ center, fixture, radius }) => [
    { x: center.x - radius, y: center.y - radius },
    { x: center.x + radius, y: center.y + radius },
    { x: fixture.x - 6, y: fixture.y - 6 },
    { x: fixture.x + 6, y: fixture.y + 6 },
  ], 8, 0).map(({ items, bounds }) => {
    const graphics = scene.add.graphics()
      .setDepth(WORLD_RENDER_DEPTH.nightLight - 0.01)
      .setBlendMode(blendMode)
    for (const lamp of items) renderLampGlow(graphics, lamp, profile)
    return { graphics, bounds }
  })
}

/** Small fixture glows and brake lights, without a second beam geometry pass. */
export function renderNightLights(
  graphics: Phaser.GameObjects.Graphics,
  lights: readonly VehicleLightTransform[],
  lamps: readonly LampPost[],
  visibleBounds?: WorldBounds,
): void {
  for (const lamp of buildLampLights(lamps)) {
    if (!lampIntersectsViewport(lamp, visibleBounds)) continue
    renderLampGlow(graphics, lamp, NIGHT_LIGHTING.grass)
  }

  drawVehicleFixtures(lights, (x, y, style) => {
    graphics.fillStyle(style.color, style.alpha)
    graphics.fillCircle(x, y, style.radius)
  })
}

export function createLampLayers(scene: Phaser.Scene, geometry: TrackGeometry, environment: TrackEnvironmentId,
  { night, blend, webgl }: { night: boolean; blend: number; webgl: boolean }): NightLampBatch[] {
  const lamps = buildLampPosts(geometry)
  const batches: NightLampBatch[] = []
  for (const batch of chunkRaceLampPosts(lamps)) {
    const graphics = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.lamp)
    renderLampPosts(graphics, batch.items, night)
    batches.push({ graphics, bounds: batch.bounds })
  }
  const glow = webgl ? createNightLampSprites : createNightLampGraphics
  if (night) batches.push(...glow(scene, lamps, blend, environment))
  return batches
}
