/** A readable slug plus a random suffix, stable while composing one draft.
 * The server's existing schedule validation remains authoritative. */
export function createCupEventIdSuffix(): string {
  return [...crypto.getRandomValues(new Uint32Array(2))].map(value => value.toString(16).padStart(8, '0')).join('')
}

export function cupEventId(title: string, suffix: string): string {
  const slug = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (!title.trim()) return ''
  const prefix = (slug || 'cup').slice(0, 64 - suffix.length - 1).replace(/-+$/, '')
  return `${prefix}-${suffix}`
}
