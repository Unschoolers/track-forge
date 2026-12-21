export const REMIX_TRACK = 'turbo-arpeggio-remix'
export type HomeTrack = typeof REMIX_TRACK | null

export function isHomeTrack(value: unknown): value is HomeTrack {
  return value === null || value === REMIX_TRACK
}
