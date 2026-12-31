/** Observations from a bounded search, with positions measured from GO across the configured laps. */
const QUALITY_KINDS = ['recovery', 'route-exit', 'missed-gate', 'timeout', 'narrow-margin', 'possible-shortcut'] as const
export type LineQualityKind = typeof QUALITY_KINDS[number]

export interface LineQualityEvidence {
  readonly kind: LineQualityKind
  readonly fromPercent: number
  readonly toPercent: number
  /** One-based checkpoint number within a lap, including the finish. */
  readonly gate?: number
  readonly attempts: number
}

export interface LineQuality {
  readonly attempts: number
  readonly finishes: number
  readonly cutoffs: number
  readonly duplicates: number
  readonly invalid: number
  readonly furthestPercent: number
  readonly evidence: readonly LineQualityEvidence[]
}

type Outcome = 'finishes' | 'cutoffs' | 'duplicates' | 'invalid'
export type LineQualityObservation = Omit<LineQualityEvidence, 'attempts'>
type Evidence = Map<string, LineQualityEvidence>

const PERCENT = 100
const BUCKET_WIDTH = 5
const LAST_BUCKET = PERCENT - BUCKET_WIDTH
const MAX_BUCKETS = QUALITY_KINDS.length * (PERCENT / BUCKET_WIDTH)

export function lineQualityPercent(completed: number, length: number): number {
  return length > 0 ? Math.floor(Math.max(0, Math.min(PERCENT, completed / length * PERCENT))) : 0
}

export function emptyLineQuality(): LineQuality {
  return { attempts: 0, finishes: 0, cutoffs: 0, duplicates: 0, invalid: 0, furthestPercent: 0, evidence: [] }
}

function entryKey({ kind, fromPercent }: LineQualityEvidence): string {
  return `${kind}/${fromPercent}`
}

function addEvidence(aggregate: Evidence, entry: LineQualityEvidence, count: 'sum' | 'max') {
  const key = entryKey(entry)
  const previous = aggregate.get(key)
  if (!previous) {
    aggregate.set(key, entry)
    return
  }
  const { kind, fromPercent, gate, attempts } = entry
  aggregate.set(key, {
    kind, fromPercent, toPercent: Math.max(previous.toPercent, entry.toPercent),
    ...(gate !== undefined && previous.gate === gate ? { gate } : {}),
    attempts: count === 'sum' ? previous.attempts + attempts : Math.max(previous.attempts, attempts),
  })
}

function sortedEvidence(entries: Evidence): readonly LineQualityEvidence[] {
  return [...entries.values()].sort((left, right) => right.attempts - left.attempts || left.fromPercent - right.fromPercent ||
    QUALITY_KINDS.indexOf(left.kind) - QUALITY_KINDS.indexOf(right.kind))
}

export function mergeLineQuality(left: LineQuality, right: LineQuality): LineQuality {
  const entries: Evidence = new Map()
  for (const entry of left.evidence) addEvidence(entries, entry, 'sum')
  for (const entry of right.evidence) addEvidence(entries, entry, 'sum')
  return {
    attempts: left.attempts + right.attempts,
    finishes: left.finishes + right.finishes,
    cutoffs: left.cutoffs + right.cutoffs,
    duplicates: left.duplicates + right.duplicates,
    invalid: left.invalid + right.invalid,
    furthestPercent: Math.max(left.furthestPercent, right.furthestPercent),
    evidence: sortedEvidence(entries),
  }
}

/** Bucket positions before counting. A trajectory contributes at most once per kind and bucket. */
export function createLineQualityCollector() {
  const counts = { attempts: 0, finishes: 0, cutoffs: 0, duplicates: 0, invalid: 0, furthestPercent: 0 }
  const entries: Evidence = new Map()
  return {
    record(outcome: Outcome, furthestPercent: number, observations: readonly LineQualityObservation[] = []) {
      counts.attempts++
      counts[outcome]++
      counts.furthestPercent = Math.max(counts.furthestPercent, furthestPercent)
      if (outcome === 'duplicates' || observations.length === 0) return
      const buckets: Evidence = new Map()
      for (const observation of observations) {
        const fromPercent = Math.min(LAST_BUCKET, Math.floor(observation.fromPercent / BUCKET_WIDTH) * BUCKET_WIDTH)
        const toPercent = Math.min(PERCENT, Math.max(fromPercent + BUCKET_WIDTH,
          Math.ceil(observation.toPercent / BUCKET_WIDTH) * BUCKET_WIDTH))
        addEvidence(buckets, { ...observation, fromPercent, toPercent, attempts: 1 }, 'max')
      }
      for (const entry of buckets.values()) addEvidence(entries, entry, 'sum')
    },
    summary(): LineQuality {
      return { ...counts, evidence: sortedEvidence(entries) }
    },
  }
}

export type LineQualityCollector = ReturnType<typeof createLineQualityCollector>

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isPercent(value: unknown): value is number {
  return isCount(value) && value <= PERCENT
}

function hasEvidenceFields(value: unknown) {
  return typeof value === 'object' && value !== null && 'kind' in value && 'fromPercent' in value &&
    'toPercent' in value && 'attempts' in value
}

function isEvidenceSpan(from: unknown, to: unknown): boolean {
  return isPercent(from) && from <= LAST_BUCKET && from % BUCKET_WIDTH === 0 &&
    isPercent(to) && to >= from + BUCKET_WIDTH && to % BUCKET_WIDTH === 0
}

function isEvidence(value: unknown): value is LineQualityEvidence {
  if (!hasEvidenceFields(value)) return false
  return QUALITY_KINDS.some(kind => kind === value.kind) && isEvidenceSpan(value.fromPercent, value.toPercent) &&
    isCount(value.attempts) && value.attempts > 0 && (!('gate' in value) || isCount(value.gate) && value.gate > 0)
}

type OutcomeCounts = Pick<LineQuality, 'attempts' | Outcome>

function hasOutcomeFields(value: object) {
  return 'attempts' in value && 'finishes' in value && 'cutoffs' in value && 'duplicates' in value && 'invalid' in value
}

function isOutcomeCounts(value: object): value is OutcomeCounts {
  if (!hasOutcomeFields(value)) return false
  const { attempts, finishes, cutoffs, duplicates, invalid } = value
  return isCount(attempts) && isCount(finishes) && isCount(cutoffs) && isCount(duplicates) && isCount(invalid) &&
    attempts === finishes + cutoffs + duplicates + invalid
}

export function isLineQuality(value: unknown): value is LineQuality {
  if (typeof value !== 'object' || value === null || !isOutcomeCounts(value)) return false
  if (!('furthestPercent' in value) || !isPercent(value.furthestPercent) || !('evidence' in value)) return false
  const { attempts, duplicates, evidence } = value
  if (!Array.isArray(evidence) || evidence.length > MAX_BUCKETS || !evidence.every(isEvidence)) return false
  return evidence.every(entry => entry.attempts <= attempts - duplicates) && new Set(evidence.map(entryKey)).size === evidence.length
}
