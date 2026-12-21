import type { CardBackground } from '@/domain/contentStudio/cardBackground'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import hearth from '../assets/seasonal/winter-legends-2026/hearth.webp'
import circuit from '@/assets/avatars/collection-track.webp'

export const BUILT_IN_BACKGROUNDS = [
  { id: 'hearth', label: 'Winter fireplace' },
  { id: 'circuit', label: 'Night circuit' },
] as const

export function cardBackgroundUrl(background: CardBackground): string {
  if (background === 'hearth') return hearth
  if (background === 'circuit') return circuit
  const endpoint = import.meta.env.VITE_TRACKFORGE_ADMIN_API_URL
  const base = endpoint && /^https:\/\/[^/]+$/.test(endpoint) ? `${endpoint}/api` : TRACKFORGE_API_BASE
  return `${base}/trackforge/card-background/${encodeURIComponent(background.id)}/${encodeURIComponent(background.revision)}`
}
