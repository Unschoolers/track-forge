import type { TerrainElevation } from './terrainElevation'
import type Phaser from 'phaser'
import type { SurfaceWeathering } from '@/domain/race/weather'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { createTerrainTerraces } from './terrainTerraces'
import { WaterGlints } from './waterGlints'

interface TerrainLighting {
  readonly environment: TrackEnvironmentId
  readonly night: boolean
  readonly sun: boolean
  readonly surface: SurfaceWeathering
  readonly animate: boolean
  readonly elevation?: TerrainElevation | undefined
}

export interface RaceTerrainEffects {
  updateWindow(bounds: WorldBounds): void
  render(seconds: number, rotation: number): void
  destroy(): void
}

export function raceTerrainEffects(
  scene: Phaser.Scene, geometry: TrackGeometry, { environment, night, sun, surface, animate, elevation }: TerrainLighting,
): RaceTerrainEffects | undefined {
  const terrain = geometry.path.terrainSurface
  const lit = sun || (night && surface === 'wet' && animate)
  const water = lit && terrain.contours.some(contour => contour.kind === 'water')
    ? new WaterGlints(scene, terrain, surface === 'wet') : undefined
  const hills = animate ? createTerrainTerraces(scene, geometry, night, environment, elevation) : undefined
  if (!hills) return water
  if (!water) return hills
  return {
    updateWindow(bounds) { water.updateWindow(bounds); hills.updateWindow(bounds) },
    render(seconds, rotation) { water.render(seconds); hills.render(seconds, rotation) },
    destroy() { water.destroy(); hills.destroy() },
  }
}
