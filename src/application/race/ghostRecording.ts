import type { GhostAppearance } from '@/domain/race/ghostAppearance'
import type { RaceVehicle } from '@/domain/race/raceState'
import { captureGhost, MAX_GHOST_FRAMES, type GhostFrame } from './ghostReplay'

/** Bounded replay recording, with explicit cuts for Arcade recoveries. */
export class GhostRecording {
  private frames: GhostFrame[]
  private interval = 0.1

  constructor(player: RaceVehicle, readonly appearance?: GhostAppearance) {
    this.frames = [captureGhost(player, 0)]
  }

  recover(before: RaceVehicle, after: RaceVehicle, elapsed: number): void {
    // Cut at the actual recovery tick; stationary samples during a manual
    // hold record the real delay without adding synthetic ghost time.
    const time = elapsed
    const last = this.frames.at(-1)
    if (last?.t === time && last.cut) {
      // Multiple resets within one physics tick share the original approach.
      this.frames[this.frames.length - 1] = { ...captureGhost(after, time), cut: true }
      return
    }
    const preTime = Math.max(0, time - 0.000001)
    while (this.frames.length > 1 && (this.frames.at(-1)?.t ?? 0) >= preTime) this.frames.pop()
    this.append(captureGhost(before, preTime))
    this.append({ ...captureGhost(after, time), cut: true })
  }

  sample(player: RaceVehicle, elapsed: number, finished = false): void {
    const time = elapsed
    const last = this.frames.at(-1)
    if (!finished && last && time < last.t + this.interval) return
    const jumped = last !== undefined && Math.hypot(player.x - last.x, player.y - last.y) >
      Math.max(85, player.speed * Math.max(0.25, (time - last.t) * 2) + 25)
    this.append({ ...captureGhost(player, time), ...(jumped ? { cut: true } : {}) })
  }

  finish(player: RaceVehicle, time: number): readonly GhostFrame[] | null {
    this.sample(player, time, true)
    return this.frames
  }

  private append(frame: GhostFrame): void {
    const last = this.frames.at(-1)
    if (last?.t === frame.t) {
      this.frames[this.frames.length - 1] = { ...frame, ...(last.cut ? { cut: true } : {}) }
      return
    }
    if (this.frames.length >= MAX_GHOST_FRAMES) {
      this.frames = compactGhostFrames(this.frames)
      this.interval *= 2
    }
    this.frames.push(frame)
  }
}

function compactGhostFrames(frames: readonly GhostFrame[]): GhostFrame[] {
  const compact: GhostFrame[] = frames[0] ? [frames[0]] : []
  for (let index = 1; index < frames.length; index += 2) {
    const left = frames[index]
    const right = frames[index + 1] ?? left
    // Prefer a cut's own timestamp instead of moving it onto a later pose.
    // With adjacent cuts retain the later cut, which still prevents a lerp.
    const kept = right?.cut ? right : left?.cut ? left : right
    if (kept) compact.push(kept)
  }
  return compact
}
