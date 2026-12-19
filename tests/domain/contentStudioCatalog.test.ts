import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bundledStudioSkins, decodeStudioContent, decodeStudioRecord, decodeStudioSummary } from '../../src/domain/contentStudio/catalog.js'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII='
const content = { id: 'yellow:sunshine', kind: 'vehicle-skin', label: 'Sunshine', rarity: 'Rare', car: 'yellow', artwork: { type: 'upload', dataUrl: png, width: 2, height: 1 } }

describe('studio catalog codec', () => {
  it('round trips valid uploads and published records', () => {
    expect(decodeStudioContent(content)).toEqual(content)
    expect(decodeStudioRecord({ content, revision: 'a'.repeat(64), state: 'published', updatedAt: 2, publishedAt: 1 }).content).toEqual(content)
  })
  it('accepts WebP dimensions and local light coordinates', () => {
    const dataUrl = 'data:image/webp;base64,UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAEAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA='
    const incomplete = 'data:image/webp;base64,UklGRhYAAABXRUJQVlA4WAoAAAAAAAAAAAAAAAACAA=='
    expect(() => decodeStudioContent({ ...content, artwork: { type: 'upload', dataUrl: incomplete, width: 2, height: 1 } })).toThrow()
    expect(() => decodeStudioContent({ ...content, artwork: { type: 'upload', dataUrl: dataUrl.slice(0, -8), width: 2, height: 1 } })).toThrow()
    const lights = { headlights: [{ x: -12, y: 3 }, { x: 12, y: -3 }], taillights: [{ x: -10, y: 4 }, { x: 10, y: -4 }] }
    expect(decodeStudioContent({ ...content, artwork: { type: 'upload', dataUrl, width: 2, height: 1 }, lights }).lights).toEqual(lights)
    expect(() => decodeStudioContent({ ...content, lights: { ...lights, headlights: [{ x: 129, y: 0 }, { x: 0, y: 0 }] } })).toThrow()
  })
  it('validates projected summaries and limits animation to reaction strips', () => {
    const { artwork: _artwork, ...base } = content
    const summary = { ...base, revision: 'a'.repeat(64), state: 'draft', updatedAt: 10 }
    expect(decodeStudioSummary(summary)).toEqual(summary)
    expect(() => decodeStudioSummary({ ...summary, revision: 'short' })).toThrow()
    expect(() => decodeStudioSummary({ ...summary, car: 'purple' })).toThrow()
    expect(() => decodeStudioContent({ ...content, frames: 1 })).toThrow()
    expect(() => decodeStudioContent({ ...content, kind: 'reaction', id: 'reaction', frames: 3 })).toThrow()
    expect(() => decodeStudioContent({ ...content, kind: 'avatar', id: 'avatar', lights: { headlights: [], taillights: [] } })).toThrow()
  })
  it('validates existing reaction grids and legacy strips', () => {
    const bytes = readFileSync('src/assets/ui/reactions/seriously.webp')
    const reaction = { ...content, id: 'reaction', kind: 'reaction', artwork: { type: 'upload', dataUrl: `data:image/webp;base64,${bytes.toString('base64')}`, width: 288, height: 288 } }
    expect(decodeStudioContent({ ...reaction, frames: 9, columns: 3, fps: 8 }).columns).toBe(3)
    expect(decodeStudioContent({ ...reaction, frames: 9 }).columns).toBeUndefined()
    expect(() => decodeStudioContent({ ...reaction, frames: 9, columns: 5 })).toThrow()
    expect(() => decodeStudioContent({ ...reaction, frames: 9, columns: 10 })).toThrow()
  })
  it('seeds existing skins and protects their identity and artwork', () => {
    const skins = bundledStudioSkins()
    expect(skins.map(skin => skin.id)).toEqual(['yellow:vintage', 'green:monster-truck', 'green:santas-sleigh'])
    for (const skin of skins) {
      expect(decodeStudioContent(skin)).toEqual(skin)
      expect(() => decodeStudioContent({ ...skin, artwork: content.artwork })).toThrow()
      expect(() => decodeStudioContent({ ...skin, kind: 'avatar' })).toThrow()
    }
  })
  it('rejects physics, mismatched identity, image claims and oversized data', () => {
    for (const bad of [
      { ...content, speed: 100 },
      { ...content, artwork: { ...content.artwork, dataUrl: png.slice(0, -12) } },
      { ...content, artwork: { ...content.artwork, dataUrl: `${png.slice(0, 50)}${png[50] === 'A' ? 'B' : 'A'}${png.slice(51)}` } },
      { ...content, id: 'green:test' },
      { ...content, artwork: { ...content.artwork, width: 3 } },
      { ...content, artwork: { ...content.artwork, dataUrl: png.replace('image/png', 'image/jpeg') } },
      { ...content, artwork: { ...content.artwork, dataUrl: `data:image/png;base64,${'A'.repeat(1100000)}` } },
      { ...content, lights: { headlights: [{ x: 0, y: 0, angle: 90 }, { x: 1, y: 1 }], taillights: [] } },
      { ...content, fps: 61 },
    ]) expect(() => decodeStudioContent(bad)).toThrow()
  })
})

it('round trips paint masks only on uploaded vehicles and rejects invalid mask data', () => {
  const keyed = { ...content, artwork: { ...content.artwork, paintMask: png } }
  expect(decodeStudioContent(keyed)).toEqual(keyed)
  expect(() => decodeStudioContent({ ...keyed, kind: 'avatar', id: 'avatar:sunshine' })).toThrow(/paint mask/i)
  expect(() => decodeStudioContent({ ...content, artwork: { ...content.artwork, paintMask: 'bogus' } })).toThrow(/mask/i)
})
