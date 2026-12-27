import type Phaser from 'phaser'
import type { RoadPath } from '@/domain/track/pathBuilder'
import type { TrackIssue } from '@/domain/track/trackValidation'

const ISSUE_RED = 0xff4242
const SECTION_MARK = { minimumPixels: 5, worldWidth: 12, opacity: 0.8 }
const LOCATION_RING = { stroke: 3, radius: 14 }

function markSections(
  graphics: Phaser.GameObjects.Graphics, path: RoadPath, sections: ReadonlySet<string>, zoom: number,
): void {
  graphics.lineStyle(Math.max(SECTION_MARK.minimumPixels / zoom, SECTION_MARK.worldWidth), ISSUE_RED, SECTION_MARK.opacity)
  graphics.beginPath()
  for (const [index, point] of path.points.entries()) {
    if (!sections.has(point.sectionId)) continue
    const next = path.points[index + 1] ?? (path.closed ? path.points[0] : undefined)
    if (!next) continue
    graphics.moveTo(point.x, point.y)
    graphics.lineTo(next.x, next.y)
  }
  graphics.strokePath()
}

export function renderEditorIssues(
  graphics: Phaser.GameObjects.Graphics,
  path: RoadPath,
  issues: readonly TrackIssue[],
  zoom: number,
): void {
  if (!issues.length) return
  const sections = new Set(issues.flatMap(issue => issue.sectionId ? [issue.sectionId] : []))
  if (sections.size) markSections(graphics, path, sections, zoom)
  graphics.lineStyle(LOCATION_RING.stroke / zoom, ISSUE_RED, 1)
  for (const { position } of issues) {
    if (position) graphics.strokeCircle(position.x, position.y, LOCATION_RING.radius / zoom)
  }
}
