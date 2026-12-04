import type { RaceSessionSnapshot } from '@/application/race/raceSession'

const POSITION_CHANGE_HOLD_MS = 600

export interface RaceHudAnnouncement {
	readonly label: string
	readonly title: string
	readonly detail: string
	readonly kind: 'gain' | 'lead' | 'loss' | 'lap'
	readonly duration: number
}

interface PendingPosition {
	readonly value: number
	readonly since: number
}

/** Owns the timing transitions for final-lap and confirmed-position announcements. */
export class RaceHudAnnouncements {
	private confirmedPosition: number | null = null
	private pendingPosition: PendingPosition | null = null
	private lastLap: number | null = null
	private bannerUntil = 0

	reset(): void {
		this.confirmedPosition = null
		this.pendingPosition = null
		this.lastLap = null
		this.bannerUntil = 0
	}

	update(snapshot: RaceSessionSnapshot, now: number): RaceHudAnnouncement | null {
		const telemetry = snapshot.telemetry
		const phase = telemetry.phase
		const racing = phase === 'running' && !snapshot.state?.paused && telemetry.elapsed >= 0.7
		const nearby = snapshot.setup?.mode === 'nearby'
		const canAnnouncePosition = telemetry.vehicleCount > 1 &&
			((snapshot.setup?.mode ?? 'normal') === 'normal' || (nearby && telemetry.positionKnown))

		if (!racing || !canAnnouncePosition) {
			// Countdown, pause, finish and unknown Nearby ranks establish a fresh baseline.
			this.confirmedPosition = canAnnouncePosition ? telemetry.position : null
			this.pendingPosition = null
		} else if (this.confirmedPosition === null) {
			this.confirmedPosition = telemetry.position
		} else if (telemetry.position === this.confirmedPosition) {
			// Briefly swapping ranks at the timing line is not a confirmed overtake.
			this.pendingPosition = null
		} else if (this.pendingPosition?.value !== telemetry.position) {
			this.pendingPosition = { value: telemetry.position, since: now }
		}

		let announcement: RaceHudAnnouncement | null = null
		if (!racing) {
			this.bannerUntil = 0
		} else if (telemetry.routeKind !== 'point-to-point' && this.lastLap !== null &&
			telemetry.lap > this.lastLap && telemetry.lap + 1 === telemetry.totalLaps) {
			announcement = {
				label: 'THE DECIDING LAP', title: 'FINAL LAP!', detail: 'EVERY SECOND COUNTS',
				kind: 'lap', duration: 1450,
			}
		} else if (this.confirmedPosition !== null && this.pendingPosition !== null &&
			now - this.pendingPosition.since >= POSITION_CHANGE_HOLD_MS && now >= this.bannerUntil) {
			// Do not interrupt a visible animation; confirm only the rank that still holds.
			const nextPosition = this.pendingPosition.value
			const gained = this.confirmedPosition - nextPosition
			this.confirmedPosition = nextPosition
			this.pendingPosition = null
			const count = Math.abs(gained)
			const detail = `${count} PLACE${count === 1 ? '' : 'S'} ${gained > 0 ? 'GAINED' : 'LOST'} · P${nextPosition}/${telemetry.vehicleCount}`
			announcement = gained > 0
				? {
					label: nextPosition === 1 ? 'YOU OWN THE FRONT' : 'NICE MOVE',
					title: nextPosition === 1 ? 'LEAD TAKEN!' : 'OVERTAKE!', detail,
					kind: nextPosition === 1 ? 'lead' : 'gain', duration: 1650,
				}
				: { label: 'FIGHT BACK', title: 'YOU GOT PASSED!', detail, kind: 'loss', duration: 1400 }
		}
		if (announcement) this.bannerUntil = now + announcement.duration
		this.lastLap = telemetry.lap
		return announcement
	}

	isActive(now: number): boolean {
		return now < this.bannerUntil
	}
}
