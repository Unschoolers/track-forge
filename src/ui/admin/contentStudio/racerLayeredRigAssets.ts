import type { LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'
import type { RigArtwork } from './racerRigSources'

export async function rigArtworkSha256(artwork: RigArtwork): Promise<string> {
  const response = await fetch(artwork.url)
  if (!response.ok) throw new Error('Could not verify the original artwork.')
  const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function verifyArtwork(pkg: LayeredRigPackage, artwork: RigArtwork, sha256?: string) {
  if (pkg.manifest.source.key !== artwork.key) throw new Error('This rig belongs to a different artwork revision.')
  if ((sha256 ?? await rigArtworkSha256(artwork)) !== pkg.manifest.source.sha256) throw new Error('The original artwork has changed. Import a rig for the current revision.')
}

async function loadLayer(pkg: LayeredRigPackage, layer: LayeredRigPackage['manifest']['layers'][number]) {
  const entry = pkg.files.find(file => file.name === layer.image)
  if (!entry) throw new Error('A layer image is missing.')
  const url = URL.createObjectURL(new Blob([new Uint8Array(entry.bytes)], { type: 'image/png' }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (image.naturalWidth !== layer.width || image.naturalHeight !== layer.height) throw new Error('Layer image dimensions do not match its mesh.')
    return [layer.id, image] as const
  } finally { URL.revokeObjectURL(url) }
}

export async function prepareLayeredRigArtwork(pkg: LayeredRigPackage, artwork: RigArtwork, sha256?: string) {
  await verifyArtwork(pkg, artwork, sha256)
  return new Map(await Promise.all(pkg.manifest.layers.map(layer => loadLayer(pkg, layer))))
}

/** Compare canonical archives without allocating additional copies. */
export function sameRigArchive(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index])
}
