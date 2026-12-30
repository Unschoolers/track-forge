import type Phaser from 'phaser'
import type { AppSnapshot } from '@/application/appState'
import { courseSections, playgroundGates } from '@/application/playground/sections'
import { objects } from '@/domain/editor/arcadeObjectives'
import { coinRadius, targetRadius } from '@/domain/playground/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { ArcadeInput } from '@/phaser/input/arcadeInput'
import type { SceneControllerPort } from '@/phaser/sceneControllerPort'
import { drawCoin, drawTarget } from './arcadeObjects'

const HIGHLIGHT = { color: 0xffb069, edge: 0x31231a, ring: 0x80e5ff, margin: 4, stroke: 2, width: 6, border: 9, opacity: .92 }

export function arcadeFramingPoints(editor: AppSnapshot['editor'], road: readonly { x: number; y: number }[]) {
  const points = road.length ? road : editor.points
  if (!editor.objectives) return points
  return [...points, ...objects(editor.objectives)]
}

export function arcadeEditorChanged(previous: AppSnapshot | undefined, next: AppSnapshot): boolean {
  return next.editor.objectives !== previous?.editor.objectives || next.editorUi.arcadeTool !== previous?.editorUi.arcadeTool
}

export function arcadeInputFor(controller: SceneControllerPort, geometry: () => TrackGeometry): ArcadeInput | undefined {
  const { editor, editorUi, playgroundAuthor } = controller.snapshot()
  const selection = editorUi.arcadeTool
  if (!selection || !playgroundAuthor || !editor.objectives) return
  if (selection.mode === 'times' && !playgroundGates(editor, geometry()).length) return
  return {
    selection, geometry,
    select: next => controller.dispatch({ type: 'arcade-tool', selection: next }),
    message: message => controller.dispatch({ type: 'report-editor-rejection', rejection: { code: 'scenery-capacity', message } }),
  }
}

export function drawArcadeEditor(graphics: Phaser.GameObjects.Graphics, state: AppSnapshot, geometry: TrackGeometry, zoom: number) {
  const rules = state.editor.objectives
  if (!rules) return
  const selection = state.editorUi.arcadeTool
  if (rules.kind === 'time-bomb') {
    if (selection?.mode !== 'times') return
    const section = courseSections(state.editor, geometry).samples(selection.index)
    if (!section[1]) return
    const line = (width: number, color: number) => {
      graphics.lineStyle(width / zoom, color, HIGHLIGHT.opacity).beginPath()
      for (const [i, { x, y }] of section.entries()) {
        if (i) graphics.lineTo(x, y)
        else graphics.moveTo(x, y)
      }
      graphics.strokePath()
    }
    line(HIGHLIGHT.border, HIGHLIGHT.edge)
    line(HIGHLIGHT.width, HIGHLIGHT.color)
    return
  }
  const coin = rules.kind === 'coin-rush'
  for (const [index, point] of objects(rules).entries()) {
    if (coin) drawCoin(graphics, point)
    else drawTarget(graphics, point)
    if (selection?.index !== index) continue
    const radius = coin ? coinRadius(point) : targetRadius(point)
    graphics.lineStyle(HIGHLIGHT.stroke / zoom, HIGHLIGHT.ring).strokeCircle(point.x, point.y, radius + HIGHLIGHT.margin / zoom)
  }
}
