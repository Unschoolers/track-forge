import { expect, it } from 'vitest'
import { CITY_SHEETS } from '@/presentation/environments/districtSheet'
import { DISTRICT_FINISHES } from '@/presentation/environments/districtCatalog'
import { PLUSH_FINISHES } from '@/presentation/environments/kidsRoom/plushPaint'
import { inventoryIssues, staleBakes } from '../../qa/visual/paintInventory'
import { PAINT_ASSETS, PAINT_FEATURES } from '../../qa/visual/paintCatalog'

it('checks the CLI inventory and bake manifests against disk', () => {
  expect(inventoryIssues()).toEqual([])
  expect(staleBakes()).toEqual([])
  for (const asset of PAINT_ASSETS.filter(entry => entry.baked)) {
    expect(asset.baked?.split('?')[0]).toBe(`/src/assets/baked/environments/${asset.path}`)
  }
})

it('rejects missing declarations and duplicate registrations', () => {
  expect(inventoryIssues(PAINT_ASSETS.slice(1)).join()).toContain('Unclassified asset')
  expect(inventoryIssues([...PAINT_ASSETS, ...PAINT_ASSETS.slice(0, 1)]).join()).toContain('duplicate asset')
})

it('keeps district and plush sheets paintable and hand-placed props and woodland fixed', () => {
  for (const feature of Object.keys(CITY_SHEETS)) expect(PAINT_FEATURES.has(feature), feature).toBe(true)
  expect(PAINT_ASSETS.find(asset => asset.path === 'scenery/plush.webp')).toMatchObject({
    feature: 'kids-teddy', policy: { mode: 'magenta', finishCount: PLUSH_FINISHES },
    grid: { columns: 4, rows: 1, cell: 256 }, normal: { kind: 'height', scale: .5 },
  })
  for (const asset of PAINT_ASSETS) {
    if (asset.feature) {
      expect(asset.policy.mode).toBe('magenta')
      if (Object.hasOwn(CITY_SHEETS, asset.feature)) expect(asset.policy).toMatchObject({ finishCount: DISTRICT_FINISHES })
    } else {
      expect(asset.policy.mode, asset.path).toBe('fixed')
    }
  }
})

it('requires a reason for every normal exemption and forbids exemptions on bakes or keyed art', () => {
  for (const asset of PAINT_ASSETS) {
    if (asset.normal.kind !== 'none') continue
    expect(asset.normal.reason.trim(), asset.path).not.toBe('')
    expect(asset.baked, asset.path).toBeUndefined()
    expect(asset.policy.mode, asset.path).toBe('fixed')
  }
})
