import type { selectSoundtrack } from '@/application/soundtrack'
import type { HomeTrack } from '@/domain/progression/seasonMedia'
import { readSeasonMedia } from '../seasonMedia'

type Selection = ReturnType<typeof selectSoundtrack>
export type MusicTrack = Selection['track'] | HomeTrack

/** Route only the home selection through the public season. Never let a late read interrupt a race. */
export function createSeasonSoundtrack(play: (track: MusicTrack, gain: number) => void, read = readSeasonMedia) {
  let selection: Selection = { track: null, gain: 1 }
  let foreground = true
  let enabled = false
  let active = false
  let override: HomeTrack = null
  let expires = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0

  function apply() {
    const { track, gain } = selection
    play(track === 'menu' ? override ?? track : track, gain)
  }
  async function refresh(ticket: number) {
    const media = await read()
    if (ticket !== generation) return
    override = media.track
    expires = Date.now() + media.validForMs
    timer = setTimeout(() => void refresh(ticket), media.validForMs)
    apply()
  }
  function sync() {
    const running = enabled && foreground && selection.track === 'menu'
    if (active !== running) {
      active = running
      generation++
      clearTimeout(timer)
      if (active) {
        if (expires <= Date.now()) override = null
        void refresh(generation)
      }
    }
    apply()
  }
  return {
    select(next: Selection, audible: boolean) {
      selection = next
      enabled = audible
      sync()
    },
    setForeground(value: boolean) {
      foreground = value
      sync()
    },
    unavailable(track: MusicTrack) {
      if (track && track === override) {
        override = null
        apply()
      }
    },
  }
}
