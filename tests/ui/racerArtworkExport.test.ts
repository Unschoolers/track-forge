// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { StudioRecord, StudioSummary } from '@/domain/contentStudio/catalog'
import { createLegendaryArtworkExporter, exportLegendaryArtwork } from '@/ui/admin/contentStudio/racerArtworkExport'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII='
const webp = 'data:image/webp;base64,UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAEAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA='
const original = {
  id: 'racer-card:precision', revision: 'a'.repeat(64), kind: 'racer-card', label: 'Precision Racer',
  rarity: 'Legendary', car: 'blue', state: 'draft', updatedAt: 1,
} satisfies StudioSummary
const revision = { ...original, revision: 'b'.repeat(64), state: 'published', publishedAt: 2 } satisfies StudioSummary
const common = { ...original, id: 'racer-card:common', rarity: 'Common' } satisfies StudioSummary
const avatar = { ...original, id: 'avatar:precision', kind: 'avatar' } satisfies StudioSummary

function record(item: StudioSummary, dataUrl: string): StudioRecord {
  return {
    revision: item.revision, state: item.state, updatedAt: item.updatedAt,
    content: { id: item.id, kind: item.kind, label: item.label, rarity: item.rarity, car: item.car, artwork: { type: 'upload', dataUrl, width: 2, height: 1 } },
  }
}

function archiveEntries(bytes: Uint8Array<ArrayBuffer>): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer)
  const entries = new Map<string, Uint8Array>()
  const decoder = new TextDecoder()
  let offset = 0
  while (view.getUint32(offset, true) === 0x04034b50) {
    const nameLength = view.getUint16(offset + 26, true)
    const dataStart = offset + 30 + nameLength
    const dataEnd = dataStart + view.getUint32(offset + 18, true)
    entries.set(decoder.decode(bytes.slice(offset + 30, dataStart)), bytes.slice(dataStart, dataEnd))
    offset = dataEnd
  }
  return entries
}

it('exports only unique custom Legendary card revisions with original bytes and an exact identity manifest', async () => {
  const client = {
    listAssets: vi.fn(async () => [original, common, revision, original, avatar]),
    readAsset: vi.fn(async ({ revision: digest }: { revision: string }) => digest === original.revision ? record(original, png) : record(revision, webp)),
  }
  const result = await exportLegendaryArtwork(client, vi.fn(), new AbortController().signal)
  if (!result) throw new Error('Expected artwork ZIP')
  expect(result.count).toBe(2)
  expect(client.listAssets).toHaveBeenCalledExactlyOnceWith('racer-card')
  expect(client.readAsset.mock.calls).toEqual([[{ id: original.id, revision: original.revision }], [{ id: revision.id, revision: revision.revision }]])
  const entries = archiveEntries(result.bytes)
  const pngName = `artwork/racer-card%3Aprecision@${original.revision}.png`
  const webpName = `artwork/racer-card%3Aprecision@${revision.revision}.webp`
  expect([...entries.keys()]).toEqual([pngName, webpName, 'artwork-manifest.json'])
  expect(entries.get(pngName)).toEqual(Uint8Array.from(atob(png.split(',')[1] ?? ''), char => char.charCodeAt(0)))
  expect(entries.get(webpName)).toEqual(Uint8Array.from(atob(webp.split(',')[1] ?? ''), char => char.charCodeAt(0)))
  expect(JSON.parse(new TextDecoder().decode(entries.get('artwork-manifest.json')))).toEqual({
    format: 'wheeligans-legendary-artwork', version: 1, artwork: [
      { id: original.id, revision: original.revision, key: `upload:${original.id}@${original.revision}`, label: original.label, rarity: 'Legendary', car: 'blue', file: pngName, width: 2, height: 1 },
      { id: revision.id, revision: revision.revision, key: `upload:${revision.id}@${revision.revision}`, label: revision.label, rarity: 'Legendary', car: 'blue', file: webpName, width: 2, height: 1 },
    ],
  })
})

it('fails without a partial ZIP when the server returns another artwork revision', async () => {
  const client = { listAssets: vi.fn(async () => [original]), readAsset: vi.fn(async () => record(revision, png)) }
  await expect(exportLegendaryArtwork(client, vi.fn(), new AbortController().signal)).rejects.toThrow('Selected Legendary artwork is unavailable.')
})

it('does not download a ZIP if there are no custom Legendary artwork records', async () => {
  const client = { listAssets: vi.fn(async () => [common, avatar]), readAsset: vi.fn(async () => record(common, png)) }
  const exporter = createLegendaryArtworkExporter(client)
  const action = exporter.root.querySelector('button')
  if (!action) throw new Error('Missing export control')
  expect(action.textContent).toBe('Export Legendary artwork')
  expect(client.listAssets).not.toHaveBeenCalled()
  action.click()
  expect(action.disabled).toBe(true)
  await vi.waitFor(() => expect(action.disabled).toBe(false))
  expect(exporter.root.textContent).toContain('No custom Legendary artwork found.')
  expect(client.readAsset).not.toHaveBeenCalled()
})

it('downloads one ZIP only after a successful manual export and restores the action', async () => {
  const client = { listAssets: vi.fn(async () => [original]), readAsset: vi.fn(async () => record(original, png)) }
  const exporter = createLegendaryArtworkExporter(client)
  const action = exporter.root.querySelector('button')
  if (!action) throw new Error('Missing export control')
  const createUrl = vi.fn(() => 'blob:legendary')
  const revokeUrl = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = createUrl
    static override revokeObjectURL = revokeUrl
  })
  vi.useFakeTimers()
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe('wheeligans-legendary-artwork.zip')
    expect(this.href).toBe('blob:legendary')
  })
  try {
    action.click(); action.click()
    await vi.waitFor(() => expect(action.disabled).toBe(false))
    expect(click).toHaveBeenCalledOnce()
    expect(createUrl).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'application/zip' }))
    expect(exporter.root.textContent).toContain('Download started: 1 Legendary artwork file(s).')
    expect(client.listAssets).toHaveBeenCalledOnce()
  } finally {
    await vi.runOnlyPendingTimersAsync()
    vi.useRealTimers(); vi.unstubAllGlobals(); click.mockRestore()
  }
})

it('suspends an in-flight export without reading artwork or downloading late results', async () => {
  let resolveList: (items: readonly StudioSummary[]) => void = () => {}
  const client = { listAssets: vi.fn(() => new Promise<readonly StudioSummary[]>(resolve => { resolveList = resolve })), readAsset: vi.fn(async () => record(original, png)) }
  const exporter = createLegendaryArtworkExporter(client)
  const action = exporter.root.querySelector('button')
  if (!action) throw new Error('Missing export control')
  action.click()
  expect(action.disabled).toBe(true)
  exporter.stop()
  resolveList([original])
  await Promise.resolve()
  await Promise.resolve()
  expect(action.disabled).toBe(false)
  expect(client.readAsset).not.toHaveBeenCalled()
  expect(exporter.root.querySelector('[role="status"]')?.textContent).toBe('')
})
