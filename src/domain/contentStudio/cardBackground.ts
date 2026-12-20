/** Uploaded backgrounds are pinned by revision. Never accept arbitrary URLs in a card. */
export type AssetRef = { readonly id: string; readonly revision: string }
export type CardBackground = 'hearth' | 'circuit' | AssetRef

export function decodeAssetRef(raw: unknown): AssetRef | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 2 ||
    !Object.hasOwn(raw, 'id') || !Object.hasOwn(raw, 'revision')) return undefined
  const { id, revision } = raw as Record<string, unknown>
  if (typeof id !== 'string' || id.length > 80 || !/^[a-z0-9]+(?:[-:][a-z0-9]+)*$/.test(id) ||
    typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)) return undefined
  return { id, revision }
}

export function decodeCardBackground(raw: unknown): CardBackground | undefined {
  return raw === 'circuit' || raw === 'hearth' ? raw : decodeAssetRef(raw)
}

export function sameBackground(a: CardBackground | undefined, b: CardBackground | undefined): boolean {
  return a === b || (typeof a === 'object' && typeof b === 'object' && a.id === b.id && a.revision === b.revision)
}
