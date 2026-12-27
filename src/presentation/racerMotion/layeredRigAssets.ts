import type { LayeredRigPackage } from './layeredRigFormat'

export interface RigArtworkIdentity {
  readonly key: string
  readonly url: string
}

export async function rigArtworkSha256(artwork: RigArtworkIdentity, signal?: AbortSignal): Promise<string> {
  const response = await fetch(artwork.url, signal ? { signal } : undefined)
  if (!response.ok) throw new Error('Could not verify the original artwork.')
  const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function verifyArtwork(pkg: LayeredRigPackage, artwork: RigArtworkIdentity, sha256?: string, signal?: AbortSignal) {
  if (pkg.manifest.source.key !== artwork.key) throw new Error('This rig belongs to a different artwork revision.')
  if ((sha256 ?? await rigArtworkSha256(artwork, signal)) !== pkg.manifest.source.sha256) throw new Error('The original artwork has changed. Import a rig for the current revision.')
  signal?.throwIfAborted()
}

async function loadLayer(pkg: LayeredRigPackage, layer: LayeredRigPackage['manifest']['layers'][number], signal?: AbortSignal) {
  signal?.throwIfAborted()
  const entry = pkg.files.find(file => file.name === layer.image)
  if (!entry) throw new Error('A layer image is missing.')
  const url = URL.createObjectURL(new Blob([new Uint8Array(entry.bytes)], { type: 'image/png' }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    signal?.throwIfAborted()
    if (image.naturalWidth !== layer.width || image.naturalHeight !== layer.height) throw new Error('Layer image dimensions do not match its mesh.')
    return [layer.id, image] as const
  } finally { URL.revokeObjectURL(url) }
}

export async function prepareLayeredRigArtwork(pkg: LayeredRigPackage, artwork: RigArtworkIdentity, sha256?: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  await verifyArtwork(pkg, artwork, sha256, signal)
  return new Map(await Promise.all(pkg.manifest.layers.map(layer => loadLayer(pkg, layer, signal))))
}
