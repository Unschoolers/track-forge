import { drawVehicleFixtures } from './vehicleLightRenderer'
import type Phaser from 'phaser'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { SurfaceWeathering } from '@/domain/race/weather'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import type { VehicleLightTransform } from '@/phaser/rendering/vehicleRenderer'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { buildLampPosts, renderLampPosts, prepareRaceLampBody, createRaceLampPostBatch, buildLampLights, LAMP_LIGHT_PROFILE, type LampLight, type LampPost } from '@/phaser/rendering/lampPostRenderer'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { chunkRaceLampPosts, type StaticWorldBatch } from '@/phaser/rendering/raceTerrainChunks'
import { getNightHeadlightBeam, NIGHT_HEADLIGHT, NIGHT_LIGHTING } from '@/presentation/nightLighting'
import { buildHeadlightMesh, RACE_BEAM_SCALE, type HeadlightBlocker, type HeadlightMesh } from './headlightOcclusion'

// Race uses additive blending in clear/snow and screen over wet asphalt;
// retain a lower exposure than the flyover without changing the shared texture.
type NightStorm = Exclude<SurfaceWeathering, 'none'>

const RACE_BEAM_ALPHA = { clear: 0.67, wet: 0.39, snow: 0.54 } as const
const MIDPOINT = 0.5

const NIGHT_BEAM_KEY = 'trackforge-headlight-beam-v5'

type NightTextures = Pick<Phaser.Textures.TextureManager, 'exists' | 'addCanvas' | 'remove'>

export function prepareNightBeamTexture(textures: Pick<NightTextures, 'exists' | 'addCanvas'>): void {
  if (!textures.exists(NIGHT_BEAM_KEY)) textures.addCanvas(NIGHT_BEAM_KEY, getNightHeadlightBeam())
}

/**
 * One cached, soft beam texture per visible vehicle. The texture is shared with
 * the pre-race flyover; moving an image is cheaper than submitting translucent
 * overlapping triangles every frame.
 */
export class NightBeamRenderer {
  private readonly beams: Phaser.GameObjects.Image[] = []
  private readonly reservedBeams: Phaser.GameObjects.Image[] = []
  private reservedShadowBeam: Phaser.GameObjects.Mesh2D | undefined
  private shadowBeam: Phaser.GameObjects.Mesh2D | undefined
  private readonly mesh: HeadlightMesh = { vertices: [], indices: [] }
  private readonly beamAlpha: number

  constructor(private readonly scene: Phaser.Scene, private readonly beamBlendMode: number, stormNight?: NightStorm) {
    this.beamAlpha = RACE_BEAM_ALPHA[stormNight ?? 'clear']
  }

  /** Detached objects join the display list at their original first-use
   * position, including when the player beam first becomes clipped. */
  reserveVehicles(count: number, clips: boolean): void {
    if (count === 0) return
    prepareNightBeamTexture(this.scene.textures)
    for (let i = this.beams.length + this.reservedBeams.length; i < count; i++) {
      const config = { key: NIGHT_BEAM_KEY, add: false }
      this.reservedBeams.push(this.scene.make.image(config))
    }
    if (clips && !this.shadowBeam && !this.reservedShadowBeam) {
      const config = { key: NIGHT_BEAM_KEY, add: false }
      this.reservedShadowBeam = this.scene.make.mesh2d(config)
    }
  }

  private addBeam(): Phaser.GameObjects.Image {
    const reserved = this.reservedBeams.pop()
    const beam = reserved ?? this.scene.add.image(0, 0, NIGHT_BEAM_KEY)
    if (reserved) this.scene.add.existing(reserved)
    return beam.setOrigin(0, MIDPOINT)
      .setDepth(WORLD_RENDER_DEPTH.nightBeam)
      .setBlendMode(this.beamBlendMode)
      .setAlpha(this.beamAlpha)
      .setScale(RACE_BEAM_SCALE)
  }

  render(vehicles: readonly VehicleLightTransform[], playerIndex = -1, blockers: readonly HeadlightBlocker[] = []): void {
    if (vehicles.length > 0) prepareNightBeamTexture(this.scene.textures)

    this.shadowBeam?.setVisible(false)
    vehicles.forEach((vehicle, index) => {
      let beam = this.beams[index]
      if (!beam) {
        beam = this.addBeam()
        this.beams.push(beam)
      }
      const frontX = (vehicle.headlights[0].x + vehicle.headlights[1].x) * MIDPOINT
      const frontY = (vehicle.headlights[0].y + vehicle.headlights[1].y) * MIDPOINT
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
      const reserved = this.reservedShadowBeam
      this.reservedShadowBeam = undefined
      if (reserved) this.scene.add.existing(reserved)
      this.shadowBeam = (reserved ?? this.scene.add.mesh2d(x, y, NIGHT_BEAM_KEY, this.mesh.vertices, this.mesh.indices))
        .setDepth(WORLD_RENDER_DEPTH.nightBeam)
        .setBlendMode(this.beamBlendMode)
        .setAlpha(this.beamAlpha)
    }
    this.shadowBeam.vertices = this.mesh.vertices
    this.shadowBeam.indices = this.mesh.indices
    this.shadowBeam.setPosition(x, y).setRotation(angle).setVisible(true)
  }

  destroy(): void {
    this.shadowBeam?.destroy()
    this.shadowBeam = undefined
    this.reservedShadowBeam?.destroy()
    this.reservedShadowBeam = undefined
    for (const beam of this.beams) beam.destroy()
    for (const beam of this.reservedBeams) beam.destroy()
    this.beams.length = 0
    this.reservedBeams.length = 0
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

// The brightest part of the gradient is toward the fixture. The long shoulder
// of the falloff reaches beyond the asphalt while leaving the texture legible.
const ROAD_GLOW = { radius: 1, focus: 0.36, stops: [
  { offset: 0, exposure: 3.6 }, { offset: 0.23, exposure: 3.25 }, { offset: 0.48, exposure: 2.35 },
  { offset: 0.70, exposure: 1.12 }, { offset: 0.90, exposure: 0.24 }, { offset: 1, exposure: 0 },
] } as const
const FIXTURE_GLOW = { radius: 8, focus: 0, stops: [
  { offset: 0, exposure: 4.3 }, { offset: 0.14, exposure: 3.35 }, { offset: 0.32, exposure: 1.6 },
  { offset: 0.65, exposure: 0.38 }, { offset: 1, exposure: 0 },
] } as const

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

const LAMP_ATLAS_KEY = 'trackforge-night-lamp-glow-v4'
const WEBGL_HALO_DENSITY = 2
const FRAME_SIZE = { road: 96, bridge: 112, fixture: 16 } as const
const FIXTURE_SIZE = 36
const LIGHT_DEPTH_INSET = 0.01
const WHITE_LIGHT = 0xffffff
const RGB_CHANNEL = { redShift: 16, greenShift: 8, mask: 255 } as const
const DAY_STORM_ALPHA = 0.74
const DAY_STORM_LAMP = { lampPool: 0xffae5a, lampFixture: 0xffda9e } as const
const HALO_FRAMES = [
  { name: 'road', x: 0, y: 0, size: FRAME_SIZE.road, ...LAMP_LIGHT_PROFILE.road, glow: ROAD_GLOW, pool: true },
  { name: 'bridge-road', x: FRAME_SIZE.road, y: 0, size: FRAME_SIZE.bridge, ...LAMP_LIGHT_PROFILE.bridge, glow: ROAD_GLOW, pool: true },
  { name: 'fixture', x: 0, y: FRAME_SIZE.bridge, size: FRAME_SIZE.fixture, radius: 1, intensity: LAMP_LIGHT_PROFILE.road.intensity, glow: FIXTURE_GLOW, pool: false },
  { name: 'bridge-fixture', x: FRAME_SIZE.fixture, y: FRAME_SIZE.bridge, size: FRAME_SIZE.fixture, radius: 1, intensity: LAMP_LIGHT_PROFILE.bridge.intensity, glow: FIXTURE_GLOW, pool: false },
] as const

interface LampAtlasColors { readonly lampPool: number; readonly lampFixture: number }
interface NightRainLamp extends LampAtlasColors { readonly lampExposure: number }
const NIGHT_RAIN_LAMPS = {
  grass: { lampPool: 0xffa142, lampFixture: 0xffc783, lampExposure: 0.88 },
  desert: { lampPool: 0xff802c, lampFixture: 0xffbc66, lampExposure: 0.94 },
  cityscape: { lampPool: 0x62ceff, lampFixture: 0xffce82, lampExposure: 0.84 },
  'kids-room': { lampPool: 0xbd65ff, lampFixture: 0xf8a6ff, lampExposure: 0.93 },
} as const satisfies Record<TrackEnvironmentId, NightRainLamp>
const NIGHT_SNOW_LAMP = { lampPool: 0xffa232, lampFixture: 0xff9827, lampExposure: 0.96 } as const
const SNOW_BLOOM = { across: 1.23, along: 1.42, fixture: 1.22 } as const
const RAIN_BLOOM = { across: 1.24, along: 1.30, fixture: 1 } as const
const CLEAR_BLOOM = { across: 1.16, along: 1.19, fixture: 1 } as const
const BRIDGE_BLOOM_LIMIT = 1.08

export function nightRainLampTint(environment: TrackEnvironmentId): number {
  return NIGHT_RAIN_LAMPS[environment].lampFixture
}

function bakeLampFrame(context: CanvasRenderingContext2D, frame: (typeof HALO_FRAMES)[number], color: number): void {
  const x = frame.x + frame.size * MIDPOINT, y = frame.y + frame.size * MIDPOINT
  const radius = frame.radius * frame.glow.radius
  const gradient = context.createRadialGradient(x - radius * frame.glow.focus, y, 0, x, y, radius)
  const { redShift, greenShift, mask } = RGB_CHANNEL
  const channels = `${color >> redShift & mask}, ${color >> greenShift & mask}, ${color & mask}`
  for (const { offset, exposure } of frame.glow.stops) {
    gradient.addColorStop(offset, `rgba(${channels}, ${frame.intensity * exposure})`)
  }
  context.fillStyle = gradient
  context.fillRect(frame.x, frame.y, frame.size, frame.size)
}

/** WebGL tints the neutral atlas. Canvas bakes the colors into a half-density
 * atlas of the same soft shapes, avoiding hard-edged vector rings. */
function registerLampAtlas(textures: NightTextures, key: string, colors?: LampAtlasColors): string {
  if (textures.exists(key)) return key
  const density = colors ? 1 : WEBGL_HALO_DENSITY
  const canvas = document.createElement('canvas')
  canvas.width = (FRAME_SIZE.road + FRAME_SIZE.bridge) * density
  canvas.height = (FRAME_SIZE.bridge + FRAME_SIZE.fixture) * density
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not create night lamp atlas canvas')
  context.scale(density, density)
  const poolColor = colors?.lampPool ?? WHITE_LIGHT
  const fixtureColor = colors?.lampFixture ?? WHITE_LIGHT
  for (const frame of HALO_FRAMES) bakeLampFrame(context, frame, frame.pool ? poolColor : fixtureColor)
  registerLampFrames(textures, key, canvas, density)
  return key
}

function registerLampFrames(textures: NightTextures, key: string, canvas: HTMLCanvasElement, density: number): void {
  const texture = textures.addCanvas(key, canvas)
  if (!texture) throw new Error('Could not register night lamp atlas')
  try {
    for (const frame of HALO_FRAMES) {
      if (!texture.add(frame.name, 0, frame.x * density, frame.y * density, frame.size * density, frame.size * density)) {
        throw new Error(`Could not register night lamp frame ${frame.name}`)
      }
    }
  } catch (error) {
    textures.remove(key)
    throw error
  }
}

function lampSpriteBounds(lamp: LampLight, width: number, height: number, fixtureSize: number): WorldBounds {
  const cos = Math.cos(lamp.angle), sin = Math.sin(lamp.angle)
  const extentX = Math.hypot(cos * width, sin * height) * MIDPOINT
  const extentY = Math.hypot(sin * width, cos * height) * MIDPOINT
  const fixtureExtent = fixtureSize * MIDPOINT
  return {
    left: Math.min(lamp.center.x - extentX, lamp.fixture.x - fixtureExtent),
    top: Math.min(lamp.center.y - extentY, lamp.fixture.y - fixtureExtent),
    right: Math.max(lamp.center.x + extentX, lamp.fixture.x + fixtureExtent),
    bottom: Math.max(lamp.center.y + extentY, lamp.fixture.y + fixtureExtent),
  }
}

interface LampSpriteOptions {
  readonly webgl?: boolean
  readonly stormDay?: boolean
  readonly stormNight?: NightStorm | undefined
}

function lampAtmosphere(environment: TrackEnvironmentId, { stormDay, stormNight }: LampSpriteOptions) {
  if (stormDay) return { colors: DAY_STORM_LAMP, exposure: DAY_STORM_ALPHA, atlas: 'storm-day', bloom: CLEAR_BLOOM }
  if (stormNight === 'snow') return { colors: NIGHT_SNOW_LAMP, exposure: NIGHT_SNOW_LAMP.lampExposure, atlas: 'storm-snow', bloom: SNOW_BLOOM }
  if (stormNight === 'wet') {
    const colors = NIGHT_RAIN_LAMPS[environment]
    return { colors, exposure: colors.lampExposure, atlas: `storm-wet-${environment}`, bloom: RAIN_BLOOM }
  }
  const colors = NIGHT_LIGHTING[environment]
  return { colors, exposure: colors.lampExposure, atlas: environment, bloom: CLEAR_BLOOM }
}

/** Renderer-owned, bounded atlas variants warmed once under the title. */
export function* prepareNightLampTextures(textures: NightTextures, webgl: boolean): Generator<void> {
  if (webgl) {
    registerLampAtlas(textures, LAMP_ATLAS_KEY)
    yield
    return
  }
  registerLampAtlas(textures, `${LAMP_ATLAS_KEY}-storm-day`, DAY_STORM_LAMP)
  yield
  registerLampAtlas(textures, `${LAMP_ATLAS_KEY}-storm-snow`, NIGHT_SNOW_LAMP)
  yield
  for (const environment of Object.keys(NIGHT_LIGHTING) as TrackEnvironmentId[]) {
    registerLampAtlas(textures, `${LAMP_ATLAS_KEY}-${environment}`, NIGHT_LIGHTING[environment])
    yield
    registerLampAtlas(textures, `${LAMP_ATLAS_KEY}-storm-wet-${environment}`, NIGHT_RAIN_LAMPS[environment])
    yield
  }
}

/** Light the ground and deck beneath their respective cars. A separate small
 * fixture bloom stays at the lamp so the light originates at the visible bulb. */
export function createNightLampSprites(
  scene: Phaser.Scene,
  lamps: readonly LampPost[],
  blendMode: number,
  environment: TrackEnvironmentId = 'grass',
  options: LampSpriteOptions = {},
): StaticWorldBatch[] {
  if (!lamps.length) return []
  const { webgl = true } = options
  const profile = NIGHT_LIGHTING[environment]
  const { colors, exposure, atlas, bloom } = lampAtmosphere(environment, options)
  const textureKey = webgl ? LAMP_ATLAS_KEY : `${LAMP_ATLAS_KEY}-${atlas}`
  const texture = registerLampAtlas(scene.textures, textureKey, webgl ? undefined : colors)
  const fixtureSize = FIXTURE_SIZE * bloom.fixture
  return buildLampLights(lamps).map(lamp => {
    const prefix = lamp.bridge ? 'bridge-' : ''
    const roadSize = lamp.bridge ? FRAME_SIZE.bridge : FRAME_SIZE.road
    const width = roadSize * profile.lampSpread.acrossRoad * (lamp.bridge ? Math.min(BRIDGE_BLOOM_LIMIT, bloom.across) : bloom.across)
    const height = roadSize * profile.lampSpread.alongRoad * bloom.along
    const image = (position: LampLight['center'], frame: string, tint: number, depth: number) => {
      const sprite = scene.add.image(position.x, position.y, texture, prefix + frame).setOrigin(MIDPOINT)
        .setDepth(depth - LIGHT_DEPTH_INSET).setBlendMode(blendMode).setAlpha(exposure)
      if (webgl) sprite.setTint(tint)
      return sprite
    }
    const surfaceDepth = lamp.bridge ? WORLD_RENDER_DEPTH.upperVehicle : WORLD_RENDER_DEPTH.vehicleShadow
    const road = image(lamp.center, 'road', colors.lampPool, surfaceDepth).setDisplaySize(width, height).setRotation(lamp.angle)
    const fixture = image(lamp.fixture, 'fixture', colors.lampFixture, WORLD_RENDER_DEPTH.nightLight).setDisplaySize(fixtureSize, fixtureSize)
    return {
      graphics: {
        get visible() { return road.visible },
        setVisible(visible: boolean) { road.setVisible(visible); fixture.setVisible(visible) },
      },
      bounds: lampSpriteBounds(lamp, width, height, fixtureSize),
    }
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
  { night, blend, webgl, stormDay = false, stormNight }: LampSpriteOptions & { night: boolean; blend: number; webgl: boolean }): StaticWorldBatch[] {
  const lamps = buildLampPosts(geometry)
  const batches: StaticWorldBatch[] = []
  const options = { webgl, stormDay, stormNight: night ? stormNight : undefined }
  const tint = lampAtmosphere(environment, options).colors.lampFixture
  const lit = night || stormDay
  const body = webgl && lamps.length ? prepareRaceLampBody(scene, lit, tint) : undefined
  for (const batch of chunkRaceLampPosts(lamps)) {
    if (body) {
      batches.push({ graphics: createRaceLampPostBatch(scene, batch.items, lit, body), bounds: batch.bounds })
    } else {
      const graphics = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.lamp)
      renderLampPosts(graphics, batch.items, lit, tint)
      batches.push({ graphics, bounds: batch.bounds })
    }
  }
  if (night || stormDay) {
    batches.push(...createNightLampSprites(scene, lamps, blend, environment, options))
  }
  return batches
}
