import type { StudioRecord, StudioSummary } from '@/domain/contentStudio/catalog'
import { createStoredZip, MAX_STORED_ZIP_BYTES, type ZipEntry } from '@/infrastructure/export/storedZip'
import { button, element } from '@/ui/dom'
import type { RacerClient } from './racerClient'

type ArtClient = Pick<RacerClient, 'listAssets' | 'readAsset'>
const MANIFEST_FILE = 'artwork-manifest.json'
const MANIFEST_INDENT = 2
const EXPORT_NAME = 'wheeligans-legendary-artwork.zip'
const URL_RELEASE_DELAY_MS = 1000
const PNG_PREFIX = 'data:image/png;base64,'
const WEBP_PREFIX = 'data:image/webp;base64,'

function artKey(item: Pick<StudioSummary, 'id' | 'revision'>): string {
  return `upload:${item.id}@${item.revision}`
}

export function legendaryArtwork(items: readonly StudioSummary[]): readonly StudioSummary[] {
  const unique = new Map<string, StudioSummary>()
  for (const item of items) {
    if (item.kind === 'racer-card' && item.rarity === 'Legendary') unique.set(artKey(item), item)
  }
  return [...unique.values()]
}

function artworkFile(record: StudioRecord, item: StudioSummary) {
  const { content, revision } = record
  if (revision !== item.revision || content.id !== item.id || content.kind !== 'racer-card' || content.rarity !== 'Legendary' || content.artwork.type !== 'upload') {
    throw new Error('Selected Legendary artwork is unavailable.')
  }
  const { dataUrl, width, height } = content.artwork
  const prefix = dataUrl.startsWith(PNG_PREFIX) ? PNG_PREFIX : dataUrl.startsWith(WEBP_PREFIX) ? WEBP_PREFIX : undefined
  if (!prefix) throw new Error('Legendary artwork must be PNG or WebP.')
  const extension = prefix === PNG_PREFIX ? 'png' : 'webp'
  const file = `artwork/${encodeURIComponent(content.id)}@${revision}.${extension}`
  return {
    entry: { name: file, bytes: Uint8Array.from(atob(dataUrl.slice(prefix.length)), char => char.charCodeAt(0)) },
    metadata: { id: content.id, revision, key: artKey(item), label: content.label, rarity: content.rarity, car: content.car, file, width, height },
  }
}

export async function exportLegendaryArtwork(client: ArtClient, progress: (status: string) => void, signal: AbortSignal) {
  progress('Finding custom Legendary artwork…')
  const items = legendaryArtwork(await client.listAssets('racer-card'))
  signal.throwIfAborted()
  if (!items.length) return undefined
  const entries: ZipEntry[] = []
  const artwork: ReturnType<typeof artworkFile>['metadata'][] = []
  let byteCount = 0
  for (const item of items) {
    progress(`Exporting Legendary artwork ${entries.length + 1} of ${items.length}…`)
    const record = await client.readAsset({ id: item.id, revision: item.revision })
    signal.throwIfAborted()
    const { entry, metadata } = artworkFile(record, item)
    byteCount += entry.bytes.length
    if (byteCount > MAX_STORED_ZIP_BYTES) throw new Error('Artwork ZIP exceeds the 64 MiB export limit.')
    entries.push(entry); artwork.push(metadata)
  }
  const manifest = { format: 'wheeligans-legendary-artwork', version: 1, artwork }
  entries.push({ name: MANIFEST_FILE, bytes: new TextEncoder().encode(JSON.stringify(manifest, null, MANIFEST_INDENT)) })
  progress('Preparing ZIP…')
  return { bytes: createStoredZip(entries), count: artwork.length }
}

export function downloadRigArchive(bytes: Uint8Array<ArrayBuffer>, filename: string): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
  const link = element('a')
  link.href = url
  link.download = filename
  link.hidden = true
  document.body.append(link)
  try { link.click() }
  finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), URL_RELEASE_DELAY_MS)
  }
}

export function createLegendaryArtworkExporter(client: ArtClient) {
  const root = element('div', 'racer-rig-row')
  const status = element('p', 'admin-status racer-rig-status')
  status.setAttribute('role', 'status')
  const action = button('Export Legendary artwork', 'racer-rig-export-legendary', () => { void run() }, 'tf-menu-action')
  let active: AbortController | undefined
  root.append(action, status)

  async function run() {
    if (active) return
    const controller = new AbortController()
    active = controller
    action.disabled = true
    try {
      const result = await exportLegendaryArtwork(client, text => { status.textContent = text }, controller.signal)
      if (controller.signal.aborted) return
      if (!result) { status.textContent = 'No custom Legendary artwork found.'; return }
      downloadRigArchive(result.bytes, EXPORT_NAME)
      status.textContent = `Download started: ${result.count} Legendary artwork file(s).`
    } catch (error) {
      if (!controller.signal.aborted) status.textContent = error instanceof Error ? error.message : 'Could not export Legendary artwork.'
    } finally {
      if (active === controller) {
        active = undefined
        action.disabled = false
      }
    }
  }

  return {
    root,
    stop() {
      active?.abort()
      active = undefined
      action.disabled = false
      status.textContent = ''
    },
  }
}

