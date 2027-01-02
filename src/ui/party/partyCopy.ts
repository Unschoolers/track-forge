import { FUSE_RANGES, type FUSE_OPTIONS } from '@/domain/party/timers'

export const partyTitles = { hide: 'Hide & Ride', potato: 'Hot Potato' }
export const partyBrief = {
  hide: 'Pick a car. You’ll find out who’s seeking when the round starts.',
  potato: 'Touch a car to pass the bomb. Wait two seconds before passing again. Each explosion costs you 1 point. Highest score wins.',
}

export function fuseCaption(option: typeof FUSE_OPTIONS[number]) {
  const { min, max } = FUSE_RANGES[option]
  return `${min}–${max}s`
}
