import { driftSkillGoal } from '@/domain/race/driftSkillGoal'
import { LOT, type Layout } from '@/domain/race/driftLayouts'
import { createUiSurface, element } from '@/ui/dom'

async function drawMap(canvas: HTMLCanvasElement, layout: Layout) {
  const { driftMapSurface, renderDriftLot, context } = await import('@/ui/driftEditor')
  canvas.width = LOT.width
  canvas.height = LOT.height
  return driftSkillGoal(renderDriftLot(context(canvas), await driftMapSurface(layout), layout))
}

export function createDriftOverview(title: string, layout: Layout) {
  const panel = createUiSurface('div', 'race-flyover-panel drift-map', 'artwork')
  const viewport = element('div', 'race-overview-shell')
  const canvas = element('canvas', 'race-flyover-overview')
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', `${title} course map`)
  canvas.setAttribute('aria-busy', 'true')
  viewport.append(canvas)
  panel.append(viewport)
  const ready = drawMap(canvas, layout).then(goal => {
    canvas.removeAttribute('aria-busy')
    return goal
  }).catch(() => {
    viewport.replaceChildren(element('span', '', 'Could not load Drift. Close and reopen to retry.'))
    return undefined
  })
  return { panel, ready }
}
