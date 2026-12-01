import { validCloudRun } from '@/infrastructure/storage/ghostRepository'
import { bestScores, decodeScore } from '@/infrastructure/storage/scoreRepository'
import type { ScoreEntry } from '@/application/ports/storage'

export interface Snapshot {
  id: string
  content: string
  createdAt: number
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => JSON.stringify(key) + ':' + canonical(item)).join(',') + '}'
  }
  return JSON.stringify(value) ?? 'null'
}

/** Only compact validated personal data. Distinct track geometry, revisions,
 * names, signatures and edits are never discarded. Unknown shapes stay intact. */
export function consolidationPlan(kind: 'track' | 'score' | 'ghost', key: string, snapshots: readonly Snapshot[]) {
  const ordered = [...snapshots].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
  if (ordered.length < 2) return { remove: [] as string[], content: undefined as string | undefined }
  const decoded = ordered.map(snapshot => ({ ...snapshot, value: JSON.parse(snapshot.content) as unknown }))
  if (kind === 'track') {
    // Equivalent JSON objects only (property order differs); keep newest,
    // preserving all semantic changes, including timestamps and raceRevision.
    const valid = decoded.filter(item => item.value && typeof item.value === 'object' && !Array.isArray(item.value) &&
      'id' in item.value && item.value.id === key)
    // At most one equivalence group per transaction. Its survivor is guarded
    // together with the deletions. Distinct authored revisions are untouched.
    for (const item of valid) {
      const identity = canonical(item.value)
      const duplicates = valid.filter(other => other.id !== item.id && canonical(other.value) === identity)
      if (duplicates.length) return { remove: duplicates.map(other => other.id), content: item.content }
    }
    return { remove: [] as string[], content: undefined }
  }
  if (kind === 'ghost') {
    const valid = decoded.flatMap(item => validCloudRun(key, item.value) ? [{ ...item, time: item.value.time }] : [])
    valid.sort((a, b) => a.time - b.time || (JSON.stringify(a.value) < JSON.stringify(b.value) ? -1 :
      JSON.stringify(a.value) > JSON.stringify(b.value) ? 1 : 0) || b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
    const best = valid[0]
    return { remove: valid.slice(1).map(item => item.id), content: best?.content }
  }
  const all = new Map<string, ScoreEntry>()
  const valid = decoded.filter(item => {
    const value = item.value
    if (!Array.isArray(value) || value.length > 1000) return false
    const scores = value.map(decodeScore)
    // Reject lossy normalization: future fields must not disappear during cleanup.
    if (scores.some((score, index) => !score || canonical(score) !== canonical(value[index]))) return false
    for (const score of scores) if (score) all.set(canonical(score), score)
    return true
  })
  if (valid.length < 2) return { remove: [] as string[], content: undefined }
  const scores = bestScores([...all.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, score]) => score))
  if (scores.length > 1000) return { remove: [] as string[], content: undefined }
  const content = JSON.stringify(scores)
  const existing = valid.find(item => item.content === content)
  return { content, remove: valid.filter(item => item.id !== existing?.id).map(item => item.id) }
}
