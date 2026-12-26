import { VOICES, type RacerVoice } from '../contentStudio/racerPersonality.js'
import { TONES, type Tone } from './story.js'

export const MEMORY_LIMIT = 50
export interface DialogueMemory {
  readonly id: string
  readonly at: number
  readonly story: string
  readonly tone: Tone
  readonly voice: RacerVoice
  readonly recalled?: Tone
}

const STORY_ID_LIMIT = 48
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const FIELDS = new Set(['id', 'at', 'story', 'tone', 'voice', 'recalled'])

function validIdentity(raw: Record<string, unknown>) {
  return typeof raw.id === 'string' && UUID.test(raw.id) &&
    typeof raw.at === 'number' && Number.isSafeInteger(raw.at) && raw.at > 0 &&
    typeof raw.story === 'string' && raw.story.length <= STORY_ID_LIMIT && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(raw.story)
}

function isMemory(raw: unknown): raw is DialogueMemory {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const fields: Record<string, unknown> = Object.fromEntries(Object.entries(raw))
  return Object.keys(fields).every(key => FIELDS.has(key)) && validIdentity(fields) &&
    TONES.some(tone => tone === fields.tone) && VOICES.some(voice => voice === fields.voice) &&
    (!Object.hasOwn(fields, 'recalled') || TONES.some(tone => tone === fields.recalled))
}

export function decodeMemories(raw: unknown): readonly DialogueMemory[] {
  if (!Array.isArray(raw) || raw.length > MEMORY_LIMIT || !raw.every(isMemory)) throw new Error('Invalid dialogue history.')
  return raw
}

export function mergeMemories(existing: readonly DialogueMemory[], incoming: readonly DialogueMemory[]): readonly DialogueMemory[] {
  const unique = new Map<string, DialogueMemory>()
  for (const entry of [...existing, ...incoming]) if (!unique.has(entry.id)) unique.set(entry.id, entry)
  return [...unique.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).slice(-MEMORY_LIMIT)
}
