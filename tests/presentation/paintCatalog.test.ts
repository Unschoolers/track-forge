import { readdirSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { expect, it } from 'vitest'
import { CITY_SHEETS } from '@/presentation/environments/districtSheet'
import { DISTRICT_FINISHES } from '@/presentation/environments/districtCatalog'
import { PAINT_ASSETS, PAINT_FEATURES } from '../../qa/visual/paintCatalog'

function files(folder: string) {
  const root = resolve('src/assets', folder)
  return readdirSync(root, { recursive: true, encoding: 'utf8', withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(root, resolve(entry.parentPath, entry.name)).split(sep).join('/'))
}

it('requires a unique policy for every source image and its actual baked counterpart', () => {
  const paths = PAINT_ASSETS.map(asset => asset.path)
  expect(paths.sort()).toEqual(files('environments').sort())
  const baked = PAINT_ASSETS.filter(asset => asset.baked)
  expect(baked.map(asset => asset.path).sort()).toEqual(files('baked/environments').sort())
  for (const asset of baked) expect(asset.baked?.split('?')[0]).toBe(`/src/assets/baked/environments/${asset.path}`)
})

it('keeps all district sheets paintable and hand-placed props and woodland fixed', () => {
  for (const feature of Object.keys(CITY_SHEETS)) expect(PAINT_FEATURES.has(feature), feature).toBe(true)
  for (const asset of PAINT_ASSETS) {
    if (asset.feature) {
      expect(asset.policy.mode).toBe('magenta')
      if (Object.hasOwn(CITY_SHEETS, asset.feature)) expect(asset.policy).toMatchObject({ finishCount: DISTRICT_FINISHES })
    } else {
      expect(asset.policy.mode, asset.path).toBe('fixed')
    }
  }
})
