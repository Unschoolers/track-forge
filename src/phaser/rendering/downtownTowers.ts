import type { TowerSheet } from '@/presentation/environments/cityscape/towerAtlas'
import { ProjectedScenery } from './projectedScenery'
import { TowerGeometry } from './towerGeometry'
import type { ZoneScene } from './zoneRenderTypes'

const ELEVATION = .31

export class DowntownTowers extends ProjectedScenery {
  constructor(scene: ZoneScene, key: string, sheet: TowerSheet, night: boolean) {
    super(scene, key, sheet.canvas, item => item.feature === 'downtown-block' ? new TowerGeometry(item, sheet, night) : undefined, () => ELEVATION)
  }
}
