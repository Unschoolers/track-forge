import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalPath, PAINT_ASSETS, type PaintAsset } from './paintCatalog'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/assets')

function files(folder: string) {
  const root = join(ROOT, folder)
  return readdirSync(root, { recursive: true, encoding: 'utf8', withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(ROOT, join(entry.parentPath, entry.name)).split(sep).join('/'))
}

function pathsFor(asset: PaintAsset) {
  const diffuse = `environments/${asset.path}`
  const files = [diffuse]
  if (asset.normal.kind !== 'none') files.push(`normal-maps/${normalPath(diffuse)}`)
  if (asset.baked) files.push(`baked/${diffuse}`)
  return files
}

export function inventoryIssues(assets: readonly PaintAsset[] = PAINT_ASSETS) {
  const remaining = new Set(['environments', 'baked/environments', 'normal-maps/environments'].flatMap(files))
  const issues: string[] = []
  for (const path of assets.flatMap(pathsFor)) {
    if (!remaining.delete(path)) issues.push(`Missing or duplicate asset: ${path}`)
  }
  for (const path of remaining) issues.push(`Unclassified asset: ${path}`)
  return issues
}

const digest = (path: string) => createHash('sha256').update(readFileSync(join(ROOT, path))).digest('hex')

export function bakeDigests(diffuse: string) {
  return {
    source: digest(diffuse), normal: digest(`normal-maps/${normalPath(diffuse)}`), baked: digest(`baked/${diffuse}`),
  }
}

export function staleBakes() {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'baked/sources.json'), 'utf8'))
  const issues: string[] = []
  for (const asset of PAINT_ASSETS.filter(entry => entry.baked)) {
    const diffuse = `environments/${asset.path}`
    const expected = manifest[diffuse]
    for (const [kind, hash] of Object.entries(bakeDigests(diffuse))) {
      if (expected?.[kind] !== hash) issues.push(`Stale lighting bake: ${diffuse} (${kind} changed)`)
    }
  }
  return issues
}
