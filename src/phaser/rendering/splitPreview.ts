import type Phaser from 'phaser'
import type { SceneControllerPort } from '@/phaser/sceneControllerPort'
import type { EditorInputController } from '@/phaser/input/editorInput'
import type { Vector2 } from '@/domain/model'
import { ROAD_GEOMETRY } from '@/domain/config'

const STYLE = { amber: 0xffad28, mint: 0x50ffbf, ink: 0x192137, white: 0xfffdf4,
  dash: 10, period: 17, width: 3, radius: 11, halo: 22, faint: 0.24, half: 0.5 }

export function syncSplitStatus(input: EditorInputController, controller: SceneControllerPort): void {
  const previous = controller.snapshot().editorUi.splitStatus ?? { draft: false, selected: false, hint: '' }
  const preview = input.splitPreview()
  const draft = input.hasSplitDraft()
  const selected = Boolean(preview?.selectedId)
  const hint = preview?.target ? 'Release to join the roads' : preview?.message || splitHint(selected, draft)
  if (previous.draft === draft && previous.selected === selected && previous.hint === hint) return
  controller.dispatch({ type: 'set-split-status', status: { draft, selected, hint } })
}

function splitHint(selected: boolean, draft: boolean): string {
  if (selected) return 'Both junctions selected'
  return draft ? 'Keep drawing to rejoin the road.' : ''
}

type Graphics = Phaser.GameObjects.Graphics
function handle(g: Graphics, p: Vector2, scale: number, snap: boolean, active: boolean): void {
  const color = snap ? STYLE.mint : STYLE.amber
  const radius = STYLE.radius * scale
  if (active) {
    g.fillStyle(color, STYLE.faint).fillCircle(p.x, p.y, STYLE.halo * scale)
    g.lineStyle(scale, color, 1).strokeCircle(p.x, p.y, STYLE.halo * scale)
  }
  g.fillStyle(STYLE.ink, 1).fillCircle(p.x, p.y, radius)
  g.lineStyle(STYLE.width * scale, color, 1).strokeCircle(p.x, p.y, radius)
  if (!snap) {
    g.fillStyle(color, 1).fillCircle(p.x, p.y, radius * STYLE.half)
    return
  }
  g.lineStyle(STYLE.width * scale, STYLE.white, 1)
  g.beginPath().moveTo(p.x - 5 * scale, p.y).lineTo(p.x - scale, p.y + 4 * scale)
    .lineTo(p.x + 6 * scale, p.y - 4 * scale).strokePath()
}

function dashedStroke(g: Graphics, points: readonly Vector2[], scale: number): void {
  const width = ROAD_GEOMETRY.surfaceWidth
  const first = points[0]
  if (!first) return
  g.lineStyle(width, STYLE.amber, STYLE.faint).beginPath().moveTo(first.x, first.y)
  for (const point of points) g.lineTo(point.x, point.y)
  g.strokePath()
  g.lineStyle(STYLE.width * scale, STYLE.amber, 1)
  let offset = 0
  for (const [index, to] of points.entries()) {
    const from = points[index - 1]
    if (!from) continue
    const dx = to.x - from.x, dy = to.y - from.y
    const length = Math.hypot(dx, dy)
    if (!length) continue
    while (offset < length) {
      const end = Math.min(length, offset + STYLE.dash * scale)
      g.lineBetween(from.x + dx * offset / length, from.y + dy * offset / length,
        from.x + dx * end / length, from.y + dy * end / length)
      offset += STYLE.period * scale
    }
    offset -= length
  }
}

export function renderSplitPreview(g: Graphics, input: EditorInputController, zoom: number, reversed: boolean): void {
  const preview = input.splitPreview()
  const scale = 1 / zoom
  if (preview && preview.points.length > 1) dashedStroke(g, preview.points, scale)
  renderJunctions(g, input, scale, reversed, preview?.selectedId)
  if (preview && !preview.selectedId) drawEndpoints(g, preview, scale)
}

function drawEndpoints(g: Graphics, preview: NonNullable<ReturnType<EditorInputController['splitPreview']>>, scale: number): void {
  const first = preview.points[0]
  if (first) handle(g, first, scale, false, true)
  const tip = preview.points.at(-1)
  if (preview.target) handle(g, preview.target, scale, true, true)
  else if (tip && tip !== first) {
    g.fillStyle(STYLE.ink, 1).fillCircle(tip.x, tip.y, STYLE.radius * scale)
    g.lineStyle(STYLE.width * scale, STYLE.amber, 1).strokeCircle(tip.x, tip.y, STYLE.radius * scale)
    g.fillStyle(STYLE.white, 1).fillCircle(tip.x, tip.y, STYLE.width * scale)
  }
}

export function renderSplitDrag(g: Graphics, preview: NonNullable<ReturnType<EditorInputController['splitPreview']>>, zoom: number): void {
  dashedStroke(g, preview.points, 1 / zoom)
  if (preview.target) handle(g, preview.target, 1 / zoom, true, true)
}

export function renderJunctions(g: Graphics, input: EditorInputController, scale: number, reversed: boolean, selectedId?: string): void {
  for (const pair of input.splitHandles()) {
    handle(g, pair.entry, scale, reversed, pair.id === selectedId)
    handle(g, pair.exit, scale, !reversed, pair.id === selectedId)
  }
}
