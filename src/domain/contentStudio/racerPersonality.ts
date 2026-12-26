export const VOICES = ['cool', 'bold', 'mischief', 'sunny'] as const
export const TOPICS = ['mixed', 'racing', 'garage'] as const

export type RacerVoice = typeof VOICES[number]
export type RacerTopic = typeof TOPICS[number]

export interface RacerPersonality {
  readonly voice: RacerVoice
  readonly topic: RacerTopic
}

export interface RacerPersonalityRecord {
  readonly id: string
  readonly revision: number
  readonly personality: RacerPersonality | null
}

const MAX_RACER_ID_LENGTH = 48

export function isRacerPersonalityId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_RACER_ID_LENGTH && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
}

function hasFields<Key extends string>(raw: unknown, fields: readonly Key[]): raw is Record<Key, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) &&
    Object.keys(raw).length === fields.length && fields.every(key => Object.hasOwn(raw, key))
}

function decodePersonality(raw: unknown): RacerPersonality | null {
  if (raw === null) return null
  if (!hasFields(raw, ['voice', 'topic'])) throw new Error('Invalid racer personality.')
  const voice = VOICES.find(value => value === raw.voice)
  const topic = TOPICS.find(value => value === raw.topic)
  if (!voice || !topic) throw new Error('Invalid racer personality.')
  return { voice, topic }
}

export function decodeRacerPersonalityRecord(raw: unknown): RacerPersonalityRecord {
  if (!hasFields(raw, ['id', 'revision', 'personality'])) throw new Error('Invalid racer personality record.')
  const { id, revision, personality } = raw
  if (!isRacerPersonalityId(id) || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new Error('Invalid racer personality record.')
  }
  return { id, revision, personality: decodePersonality(personality) }
}
