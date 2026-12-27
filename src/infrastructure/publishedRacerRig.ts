import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import type { HomeRacerRigSource } from '@/presentation/homeRacerRig'
import { rigArtworkSha256 } from '@/presentation/racerMotion/layeredRigAssets'
import { decodeWheelRig, MAX_LAYERED_RIG_BYTES } from '@/presentation/racerMotion/layeredRigFormat'

const NOT_FOUND = 404

export async function loadPublishedRacerRig(source: HomeRacerRigSource, url: string, signal: AbortSignal) {
  const base = `${TRACKFORGE_API_BASE}/trackforge/racer-rig`
  const sourceSha256 = source.kind === 'bundled' ? await rigArtworkSha256({ key: source.key, url }, signal) : undefined
  const route = source.kind === 'bundled'
    ? `${base}?key=${encodeURIComponent(source.key)}&sourceSha256=${sourceSha256}`
    : `${base}/${encodeURIComponent(source.id)}/${encodeURIComponent(source.revision)}/legendary`
  const response = await fetch(route, { signal })
  if (response.status === NOT_FOUND) return undefined
  if (!response.ok) throw new Error('Published racer rig unavailable.')
  const length = Number(response.headers.get('Content-Length'))
  if (length > MAX_LAYERED_RIG_BYTES) throw new Error('Published racer rig is too large.')
  const bytes = new Uint8Array(await response.arrayBuffer())
  const pkg = await decodeWheelRig(bytes)
  const key = response.headers.get('X-Racer-Rig-Source-Key')
  if (key !== pkg.manifest.source.key || (source.kind === 'bundled' && key !== source.key) ||
    (source.kind === 'uploaded' && !key.startsWith('upload:'))) throw new Error('Unexpected racer rig identity.')
  return { pkg, artwork: { key, url }, sourceSha256 }
}
