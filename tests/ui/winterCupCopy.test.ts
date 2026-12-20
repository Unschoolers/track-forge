// @vitest-environment jsdom
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CAR_IDS, type CarId } from '@/domain/carId'
import type { StudioContent, StudioRecord } from '@/domain/contentStudio/catalog'
import type { RacerDefinition, RacerRecord } from '@/domain/contentStudio/racers'
import type { SeasonCardFraming } from '@/domain/progression/seasonCardFraming'
import { winterCardOutfit, WINTER_DRIVER_LABEL } from '@/domain/progression/winterCards'
import { winterCardArtwork, winterPortrait } from '@/presentation/winterArtwork'
import { createWinterCupDraft, winterCupAssetCar, winterCupId } from '@/ui/admin/contentStudio/winterCupCopy'

vi.mock('@/ui/admin/contentStudio/artworkImport', () => ({
  importStudioArtwork: vi.fn(async (file: File) => ({
    type: 'upload', dataUrl: `data:image/webp;base64,${file.name}`, width: 1, height: 1,
  })),
}))

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function client() {
  return {
    saveAsset: vi.fn(async (content: StudioContent): Promise<StudioRecord> => ({
      content, revision: digest(content), state: 'draft', updatedAt: 1,
    })),
    saveRacer: vi.fn(async (definition: RacerDefinition): Promise<RacerRecord> => ({
      definition, revision: digest(definition), state: 'draft', updatedAt: 1,
    })),
    publishRacer: vi.fn(),
    publishAsset: vi.fn(),
  }
}

const fetchArtwork = vi.fn(async (url: string) => ({
  ok: true, blob: async () => new Blob([url], { type: 'image/webp' }),
}))

beforeEach(() => vi.stubGlobal('fetch', fetchArtwork))
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals() })

it.each(CAR_IDS)('copies the real %s Winter artwork into a separate unpublished racer', async car => {
  const api = client()
  const result = await createWinterCupDraft(api, car, { revision: 1, cards: {} })
  const assets = api.saveAsset.mock.calls.map(([content]) => content)
  expect(assets.map(asset => [asset.kind, asset.rarity, asset.car])).toEqual([
    ['avatar', 'Common', car], ['racer-card', 'Common', car],
    ['avatar', 'Legendary', car], ['racer-card', 'Legendary', car],
  ])
  expect(fetchArtwork.mock.calls.map(([url]) => url)).toEqual(expect.arrayContaining([
    winterPortrait(car, 'Common'), winterPortrait(car, 'Legendary'),
    winterCardArtwork(car, 'Common'), winterCardArtwork(car, 'Legendary'),
  ]))
  expect(result.definition.id).toBe(winterCupId(car))
  expect(result.definition.label).toBe(`Winter Legends · ${WINTER_DRIVER_LABEL[car]}`)
  expect(result.definition.avatar).toEqual({ id: assets[0]?.id, revision: digest(assets[0]) })
  expect(result.definition.avatarVariants?.Legendary).toEqual({ id: assets[2]?.id, revision: digest(assets[2]) })
  expect(result.definition.cards.Common).toEqual({ id: assets[1]?.id, revision: digest(assets[1]) })
  expect(result.definition.cards.Legendary).toEqual({ id: assets[3]?.id, revision: digest(assets[3]) })
  expect(result.state).toBe('draft')
  expect(api.publishRacer).not.toHaveBeenCalled()
  expect(api.publishAsset).not.toHaveBeenCalled()
  expect(winterCupAssetCar(assets[0]?.id ?? '')).toBe(car)
  expect(winterCupAssetCar(assets[2]?.id ?? '')).toBe(car)
  expect(winterCupAssetCar(assets[1]?.id ?? '')).toBeUndefined()
})

it('pins independent effective scenes and inherits Common for intermediate tiers', async () => {
  const car: CarId = 'yellow'
  const common = winterCardOutfit(car, 'Common')
  const legendary = winterCardOutfit(car, 'Legendary')
  const background = { id: 'background:custom', revision: 'a'.repeat(64) }
  const snapshot: SeasonCardFraming = {
    revision: 8, background: 'circuit', backgrounds: { [legendary]: background },
    cards: { [common]: { x: 0.1, y: 0.2, scale: 1.2 }, [legendary]: { x: -0.1, y: 0, scale: 0.8 } },
  }
  const original = structuredClone(snapshot)
  const result = await createWinterCupDraft(client(), car, snapshot)
  expect(snapshot).toEqual(original)
  expect(result.definition.scenes).toEqual({
    Common: { background: 'circuit', framing: original.cards[common] },
    Legendary: { background, framing: original.cards[legendary] },
  })
  background.id = 'background:changed'
  expect(result.definition.scenes?.Legendary?.background).toEqual(original.backgrounds?.[legendary])
  expect(result.definition.cards.Rare).toBeUndefined()
  expect(result.definition.cards['Super Rare']).toBeUndefined()
})

it('pins the bundled hearth and default placement when no season overrides exist', async () => {
  const result = await createWinterCupDraft(client(), 'blue', { revision: 0, cards: {} })
  const scene = { background: 'hearth', framing: { x: 0, y: 0, scale: 1 } }
  expect(result.definition.scenes).toEqual({ Common: scene, Legendary: scene })
})

it('recognizes only the exact copied avatar namespaces', () => {
  for (const car of CAR_IDS) {
    expect(winterCupAssetCar(`avatar:cup-winter-legends-2026-${car}-common`)).toBe(car)
    expect(winterCupAssetCar(`avatar:cup-winter-legends-2026-${car}-legendary`)).toBe(car)
    expect(winterCupAssetCar(`avatar:cup-winter-legends-2026-${car}-common-extra`)).toBeUndefined()
  }
  expect(winterCupAssetCar('avatar:cup-winter-legends-2026-purple-common')).toBeUndefined()
})

it('preloads all artwork before any write and rejects failed responses', async () => {
  const api = client()
  fetchArtwork.mockResolvedValueOnce({ ok: false, blob: async () => new Blob() })
  await expect(createWinterCupDraft(api, 'red', { revision: 0, cards: {} })).rejects.toThrow('Could not load')
  expect(api.saveAsset).not.toHaveBeenCalled()
  expect(api.saveRacer).not.toHaveBeenCalled()
})

it('stops before saving the racer on failure and retries with the same asset identities', async () => {
  const api = client()
  api.saveAsset.mockImplementationOnce(async content => ({
    content, revision: digest(content), state: 'draft', updatedAt: 1,
  })).mockRejectedValueOnce(new Error('Unavailable'))
  const snapshot = { revision: 0, cards: {} }
  await expect(createWinterCupDraft(api, 'green', snapshot)).rejects.toThrow('Unavailable')
  expect(api.saveRacer).not.toHaveBeenCalled()
  const first = api.saveAsset.mock.calls[0]?.[0]
  const result = await createWinterCupDraft(api, 'green', snapshot)
  expect(api.saveAsset.mock.calls[2]?.[0]).toEqual(first)
  expect(api.saveRacer).toHaveBeenCalledTimes(1)
  expect(result.state).toBe('draft')
})
