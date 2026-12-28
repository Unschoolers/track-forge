import type { RacerRecord } from '@/domain/contentStudio/racers'

const prefixLength = 8

export function racerIdentity(ref: { id: string; revision?: string }) {
  const version = ref.revision ? ` · Version ${ref.revision.slice(0, prefixLength)}` : ''
  return `Racer ID ${ref.id}${version}`
}

export function artIdentity(ref: { revision: string }) {
  return `Art ID ${ref.revision.slice(0, prefixLength)}`
}

export function racerVersion(record: RacerRecord) {
  return racerIdentity({ id: record.definition.id, revision: record.revision })
}

export function legendaryIdentity(record: RacerRecord) {
  const art = record.definition.cards.Legendary
  return art && 'id' in art ? `Legendary · ${artIdentity(art)}` : ''
}
