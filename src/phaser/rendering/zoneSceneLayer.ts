import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import type Phaser from 'phaser'
import type { AppSnapshot } from '@/application/appState'
import { groundViewportBounds, type GroundViewport } from '@/presentation/environments/groundTexture'
import type { ZonePlacement } from '@/presentation/environments/zonePlacement'
import type { SceneryZones } from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { Track } from '@/domain/model'
import { prepareSceneryZones } from '@/presentation/environments/zonePresentation'
import { SceneryZoneRenderer } from './sceneryZoneRenderer'

export function raceZones(scene: Phaser.Scene, track: Track, geometry: TrackGeometry, night: boolean, animate: boolean) {
  const items = prepareSceneryZones(track, geometry)?.all()
  if (!items?.length) return
  const renderer = new SceneryZoneRenderer(scene)
  try {
    renderer.render(items, night, animate)
    return renderer
  } catch (error) {
    renderer.destroy()
    throw error
  }
}

/** Only committed editor revisions bake scenery. Strokes preview their mask separately. */
export class EditorZoneLayer {
  private rendered: SceneryZones | undefined
  private renderer: SceneryZoneRenderer | undefined
  private placement: ZonePlacement | undefined

  constructor(private readonly scene: Phaser.Scene, private readonly geometry: () => TrackGeometry) {}

  invalidate(): void {
    this.rendered = undefined
  }

  render({ editor, currentTrack }: Pick<AppSnapshot, 'editor' | 'currentTrack'>, view: GroundViewport): void {
    const zones = activeSceneryZones(editor)
    if (this.rendered !== zones) {
      this.placement = zones.length ? prepareSceneryZones(editor, this.geometry()) : undefined
      this.rendered = zones
    }
    if (!this.placement) {
      this.clear()
      return
    }
    this.renderer ??= new SceneryZoneRenderer(this.scene)
    this.renderer.renderPlacement(this.placement, currentTrack?.lighting === 'night', groundViewportBounds(view))
  }

  private clear(): void {
    this.renderer?.destroy()
    this.renderer = undefined
  }

  destroy(): void {
    this.clear()
    this.placement = undefined
    this.invalidate()
  }
}
