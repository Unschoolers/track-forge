import type { RoadPath } from '@/domain/track/pathBuilder'

export interface RaceTurnCue {
	readonly direction: 'left' | 'right'
	/** Approximate world distance from the player's current sample to the turn. */
	readonly distance: number
}

const TURN_THRESHOLD_RADIANS = Math.PI / 6
const TANGENT_SPAN = 3
const MIN_PERSISTENT_HEADINGS = 3
const MAX_LOOKAHEAD_SAMPLES = 48

function turnDirection(baselineX: number, baselineY: number, tangentX: number, tangentY: number): RaceTurnCue['direction'] | null {
	if (Math.hypot(tangentX, tangentY) < 0.001) return null
	const cross = baselineX * tangentY - baselineY * tangentX
	const dot = baselineX * tangentX + baselineY * tangentY
	const angle = Math.atan2(cross, dot)
	// A near-reversal has no useful left/right side for a small HUD arrow.
	if (Math.abs(angle) >= (Math.PI * 5) / 6) return null
	if (angle >= TURN_THRESHOLD_RADIANS) return 'right'
	return angle <= -TURN_THRESHOLD_RADIANS ? 'left' : null
}

function validPathIndex(index: number, count: number): boolean {
	return Number.isInteger(index) && index >= 0 && index < count
}

function turnLookaheadLimit(path: RoadPath, playerPathIndex: number, step: number): number {
	const count = path.points.length
	const openPathRemaining =
		step > 0 ? count - playerPathIndex - 1 : playerPathIndex
	const lookaheadLimit = Math.min(
		MAX_LOOKAHEAD_SAMPLES,
		path.closed ? count - 1 : openPathRemaining,
	)
	return lookaheadLimit
}

/**
 * Finds the first sustained change in the sampled road heading ahead of the
 * player. The fixed scan budget keeps this suitable for per-frame HUD updates.
 */
export function upcomingRaceTurnCue(
	path: RoadPath,
	playerPathIndex: number,
	reversed: boolean,
): RaceTurnCue | null {
	if (!Array.isArray(path?.points)) return null
	const count = path.points.length
	if (
		count < TANGENT_SPAN * 2 + MIN_PERSISTENT_HEADINGS ||
		!validPathIndex(playerPathIndex, count)
	)
		return null

	const step = reversed ? -1 : 1
	const sample = (ahead: number) => {
		const index = playerPathIndex + step * ahead
		if (!path.closed && (index < 0 || index >= count)) return undefined
		const wrapped = ((index % count) + count) % count
		const point = path.points[wrapped]
		return point && Number.isFinite(point.x) && Number.isFinite(point.y)
			? point
			: undefined
	}
	const origin = sample(0)
	const baselineStart = sample(-TANGENT_SPAN)
	const baselineEnd = baselineStart ? origin : sample(TANGENT_SPAN)
	if (!origin || !baselineEnd) return null
	const baselineFrom = baselineStart ?? origin
	const baselineX = baselineEnd.x - baselineFrom.x
	const baselineY = baselineEnd.y - baselineFrom.y
	if (Math.hypot(baselineX, baselineY) < 0.001) return null

	let cumulativeDistance = 0
	let previous = origin
	let persistentDirection: 'left' | 'right' | null = null
	let persistentCount = 0
	let candidateDistance = 0
	const lookaheadLimit = turnLookaheadLimit(path, playerPathIndex, step)

	for (let ahead = 1; ahead <= lookaheadLimit; ahead += 1) {
		const current = sample(ahead)
		if (!current) break
		cumulativeDistance += Math.hypot(
			current.x - previous.x,
			current.y - previous.y,
		)
		previous = current
		if (ahead < TANGENT_SPAN) continue

		const start = sample(ahead - TANGENT_SPAN)
		if (!start) break
		const tangentX = current.x - start.x
		const tangentY = current.y - start.y
		const direction = turnDirection(baselineX, baselineY, tangentX, tangentY)
		if (!direction) {
			persistentDirection = null
			persistentCount = 0
		} else if (direction === persistentDirection) {
			persistentCount += 1
		} else {
			persistentDirection = direction
			persistentCount = 1
			candidateDistance = cumulativeDistance
		}
		if (persistentCount >= MIN_PERSISTENT_HEADINGS && persistentDirection) {
			return {
				direction: persistentDirection,
				distance: Math.max(0, candidateDistance),
			}
		}
	}
	return null
}
