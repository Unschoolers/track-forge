import { bindMesh, height, width } from './mesh.js'
import type { RacerRig } from './rig.js'

export const reactionMs = 2400
const cycle = 2 * Math.PI
const bump = (x: number) => Math.abs(x) < 1 ? (1 + Math.cos(Math.PI * x)) / 2 : 0
const spring = (t: number) => t > 0 ? Math.sin(t * 23) * Math.exp(-5 * t) : 0

const chestBreath = 1.8
const chestFollow = 5.4
const chestFollowSeconds = 1.35
const chestLeftDelay = 0.08
const chestRightDelay = 0.13
const chestExpansion = 0.16

function chestMotion(a: number, t: number, delay: number) {
  return -chestBreath * Math.sin(2 * a - delay * cycle) +
    chestFollow * spring(t - delay) * bump(t / chestFollowSeconds)
}

function sample(now: number, elapsed: number, rig: RacerRig) {
  const a = cycle * (now % 6000) / 6000
  const t = elapsed / 1000
  const blink = bump(((now % 6000) - 895) / 105) + bump(((now % 6000) - 4800) / 95)
  const surprise = bump((t - 0.22) / 0.22)
  const laugh = bump((t - 1.04) / 0.14) + 0.72 * bump((t - 1.34) / 0.14)
  const lean = bump((t - 1.05) / 0.99)
  const kick = spring(t) * bump(t / 1.4)
  const follow = spring(t - 0.1) * bump(t / 1.6)
  const sign = rig.direction
  return {
    shift: sign * (5 * Math.sin(a) + 12 * kick - 10 * lean),
    rise: -2.4 * Math.sin(2 * a) - 7 * surprise + 6 * laugh - 4 * kick,
    tilt: sign * (0.048 * Math.sin(a * 2 - 0.55) - 0.145 * lean + 0.085 * kick),
    blink: 0.79 * Math.max(blink, bump((t - 0.16) / 0.105), bump((t - 1.17) / 0.28)),
    flutter: 3.6 * Math.sin(a * 2 - 1.2) + 9 * follow + 1.8 * laugh,
    gesture: surprise + 0.38 * lean + 0.28 * Math.sin(a * 2),
    prop: rig.lift * (0.19 * Math.sin(a * 2 - 0.9) - lean + 0.34 * follow),
    chestLeft: rig.chest?.[0] ? chestMotion(a, t, chestLeftDelay) : 0,
    chestRight: rig.chest?.[1] ? chestMotion(a, t, chestRightDelay) : 0,
  }
}

type Vertex = ReturnType<typeof bindMesh>['vertices'][number]
function deform(v: Vertex, motion: ReturnType<typeof sample>, rig: RacerRig, out: Float32Array, i: number) {
  const dx = v.x - rig.neck[0]
  const dy = v.y - rig.neck[1]
  const roll = v.head * motion.tilt
  const arm = motion.gesture * v.reach
  const chestLeft = v.chestLeft * motion.chestLeft
  const chestRight = v.chestRight * motion.chestRight
  const x = motion.shift * v.spine - dy * roll + v.hair * motion.flutter + rig.gesture[0] * arm +
    chestExpansion * (chestLeft - chestRight)
  const y = motion.rise * v.spine + dx * roll + v.lid * motion.blink + rig.gesture[1] * arm + v.prop * motion.prop +
    chestLeft + chestRight
  out[i] = (v.x + x) / width
  out[i + 1] = (v.y + y) / height
}

/** One player per visible portrait. Use one monotonic clock for tap and sample.
 * Positions are interleaved XY in normalized image space, Y down. Reused on every sample. */
export function createRacerMotion(rig: RacerRig) {
  const { vertices, uv, indices } = bindMesh(rig)
  const positions = new Float32Array(uv.length)
  let lastTap = -reactionMs
  return {
    uv, indices,
    tap(now: number) {
      if (now - lastTap < reactionMs) return false
      lastTap = now
      return true
    },
    sample(now: number) {
      const elapsed = now - lastTap
      const motion = sample(now, elapsed < reactionMs ? elapsed : 0, rig)
      let offset = 0
      for (const v of vertices) {
        deform(v, motion, rig, positions, offset)
        offset += 2
      }
      return positions
    },
  }
}
