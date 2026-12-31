import type { EditorViewport } from './editorCamera'

/** Fit against the visible gap between the real editor controls, including safe areas. */
export function editorFitViewport(viewport: EditorViewport, canvasElement: HTMLCanvasElement): EditorViewport {
  const editor = document.querySelector('[data-screen="editor"]')
  const canvas = canvasElement.getBoundingClientRect()
  if (!editor || canvas.width === 0 || canvas.height === 0) return viewport

  const controls = editor.querySelectorAll(
    '.topbar, .tool-rail, .history-actions, .status-pill, .editor-context-dock, .editor-actions, ' +
    '.diagnostic-panel, .crossing-control, .point-control, .start-control',
  )
  const margin = 4
  const scaleX = viewport.width / canvas.width
  const scaleY = viewport.height / canvas.height
  const coveredAreas = Array.from(controls, control => control.getBoundingClientRect())
    .filter(rect => rect.width > 0 && rect.height > 0)
    .map(rect => ({
      left: (rect.left - canvas.left - margin) * scaleX,
      right: (rect.right - canvas.left + margin) * scaleX,
      top: (rect.top - canvas.top - margin) * scaleY,
      bottom: (rect.bottom - canvas.top + margin) * scaleY,
    }))
  return { ...viewport, coveredAreas }
}
