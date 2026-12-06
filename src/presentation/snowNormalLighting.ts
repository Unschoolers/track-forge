import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { bakeGroundSun } from '@/phaser/rendering/groundSunBake'
import type { MaterialOptions } from './surfaceMaterial'

type Surface = MaterialOptions['surface']
const PROFILES = {
  ground: { directions: 8, intensity: 1.3, ambient: .35 },
  road: { directions: 4, intensity: .7, ambient: .5 },
} as const
type Profile = keyof typeof PROFILES
const SUN_ANGLE = Math.atan2(-WORLD_LIGHTING.sunShadowDirection.y, -WORLD_LIGHTING.sunShadowDirection.x)

export function snowLightIndex(rotation: number, directions: number): number {
  const step = Math.PI * 2 / directions
  const index = Math.round((SUN_ANGLE - rotation) / step)
  return ((index % directions) + directions) % directions
}

/** Offline normals remain in their original atlas coordinates. Select the
 * local light direction before rotating the stamp into world space. */
export class SnowNormalLighting {
  private readonly lit = new Map<string, HTMLCanvasElement>()

  constructor(private readonly diffuse: HTMLImageElement, private readonly normal: HTMLImageElement) {
    if (diffuse.naturalWidth !== normal.naturalWidth || diffuse.naturalHeight !== normal.naturalHeight) {
      throw new Error('Snow normal and diffuse atlas dimensions must align')
    }
  }

  image(rotation: number, surface: Surface): HTMLCanvasElement {
    const profile = surface === 'road' ? 'road' : 'ground'
    return this.variant(profile, snowLightIndex(rotation, PROFILES[profile].directions))
  }

  /** Each step bakes one shared atlas, not a tile or a game object. */
  *prepare(): Generator<number, void, void> {
    const total = PROFILES.ground.directions + PROFILES.road.directions
    let done = 0
    for (const profile of ['ground', 'road'] as const) {
      for (let index = 0; index < PROFILES[profile].directions; index++) {
        this.variant(profile, index)
        yield ++done / total
      }
    }
  }

  private variant(profile: Profile, index: number): HTMLCanvasElement {
    const key = profile + ':' + index
    const cached = this.lit.get(key)
    if (cached) return cached
    const { directions, intensity, ambient } = PROFILES[profile]
    const canvas = bakeGroundSun(this.diffuse, this.normal, {
      angle: index * Math.PI * 2 / directions, intensity, ambient,
    })
    this.lit.set(key, canvas)
    return canvas
  }
}
