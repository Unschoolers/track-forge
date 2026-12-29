import { expect, it } from 'vitest'
import { createEditorState, type EditorState } from '@/domain/editor/editorState'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { reviewEditorZones } from '@/presentation/environments/editorZoneReview'

function field(kind: ZoneKind, density = 100) {
  return Array.from({ length: 30 * 18 }, (_, index) => ({
    x: index % 30 - 15, y: Math.floor(index / 30) - 9, kind, density, seed: 73,
  }))
}

function review(editor: EditorState) {
  const job = reviewEditorZones(editor, buildTrackGeometry(editor))
  let step = job.next()
  while (!step.done) step = job.next()
  return step.value
}

it('counts markets and cottages together, leaving plants out of the landmark count', () => {
  const { reviews, items } = review({ ...createEditorState(), sceneryZones: field('small-town') })
  const homes = items.filter(item => item.feature === 'cottage')
  const markets = items.filter(item => item.feature === 'market')
  expect(markets.length).toBeGreaterThan(0)
  expect(homes.length).toBeGreaterThan(0)
  expect(reviews).toMatchObject([{ kind: 'small-town', placed: homes.length + markets.length, total: items.length }])
  expect(reviews[0]?.tip).toBeUndefined()
})

it('uses only the active layer and keeps a single example for scattered patches of the same kind', () => {
  const clearing = field('pasture', 20).filter(cell => Math.abs(cell.x) > 4)
  const editor = { ...createEditorState(), sceneryZones: clearing, desertAppearance: { sceneryZones: field('desert-oasis') } }
  const meadow = review(editor)
  expect(meadow.reviews).toMatchObject([{ kind: 'pasture', reason: 'density', placed: 0 }])
  const desert = review({ ...editor, environmentId: 'desert' })
  expect(desert.reviews).toMatchObject([{ kind: 'desert-oasis', total: desert.items.length }])
  expect(review({ ...editor, environmentId: 'cityscape' })).toEqual({ items: [], reviews: [] })
})

it('explains a real footprint failure ahead of surrounding low-density cells', () => {
  const sparse = field('pasture', 20).filter(cell => Math.abs(cell.x) > 4)
  const single = { x: 0, y: 0, kind: 'pasture' as const, density: 100, seed: 73 }
  const { reviews } = review({ ...createEditorState(), sceneryZones: [...sparse, single] })
  expect(reviews).toMatchObject([{ reason: 'room', placed: 0 }])
  expect(reviews[0]?.tip).toContain('wider field')
})
