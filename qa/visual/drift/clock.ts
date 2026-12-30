import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'

const MAX_FRAME = .1
const MILLISECONDS = 1000
const ROUNDING = 1e-10

export function driveClock() {
  let last: number | undefined
  let remainder = 0
  return {
    pause() { last = undefined },
    frame(now: number, tick: () => void) {
      const dt = last === undefined ? 0 : Math.min(MAX_FRAME, (now - last) / MILLISECONDS)
      last = now
      remainder += dt
      while (remainder >= RACE_TICK_SECONDS - ROUNDING) {
        tick()
        remainder -= RACE_TICK_SECONDS
      }
      return { dt, alpha: Math.max(0, remainder) / RACE_TICK_SECONDS }
    },
  }
}
