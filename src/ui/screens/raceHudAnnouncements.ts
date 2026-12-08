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

interface ConfirmedPositionChange {
	readonly gained: number
	readonly position: number
}

/** Tracks stable race ranks independently from deciding what to announce. */
class RaceHudPositionTracker {
	private confirmedPosition: number | null = null
	private pendingPosition: PendingPosition | null = null

	reset(): void {
		this.confirmedPosition = null
		this.pendingPosition = null
	}

	update(position: number, racing: boolean, eligible: boolean, now: number, canConfirm: boolean): ConfirmedPositionChange | null {
		if (!racing || !eligible) {
			this.confirmedPosition = eligible ? position : null
			this.pendingPosition = null
			return null
		}
		if (this.confirmedPosition === null) {
			this.confirmedPosition = position
			return null
		}
		if (position === this.confirmedPosition) {
			this.pendingPosition = null
			return null
		}
		if (this.pendingPosition?.value !== position) {
			this.pendingPosition = { value: position, since: now }
			return null
		}
		if (now - this.pendingPosition.since < POSITION_CHANGE_HOLD_MS || !canConfirm) return null

		const nextPosition = this.pendingPosition.value
		const change = { gained: this.confirmedPosition - nextPosition, position: nextPosition }
		this.confirmedPosition = nextPosition
		this.pendingPosition = null
		return change
	}
}

function canAnnounceRacePosition(snapshot: RaceSessionSnapshot): boolean {
  const mode = snapshot.setup?.mode ?? 'normal'
  return snapshot.telemetry.vehicleCount > 1 &&
    (mode === 'normal' || (mode === 'nearby' && Boolean(snapshot.telemetry.positionKnown)))
}

function positionAnnouncement(change: ConfirmedPositionChange, vehicleCount: number): RaceHudAnnouncement {
  const { position, gained } = change
  const count = Math.abs(gained)
  const detail = `${count} PLACE${count === 1 ? '' : 'S'} ${gained > 0 ? 'GAINED' : 'LOST'} · P${position}/${vehicleCount}`
  if (gained <= 0) return { label: 'FIGHT BACK', title: 'YOU GOT PASSED!', detail, kind: 'loss', duration: 1400 }
  if (position === 1) return { label: 'YOU OWN THE FRONT', title: 'LEAD TAKEN!', detail, kind: 'lead', duration: 1650 }
  return { label: 'NICE MOVE', title: 'OVERTAKE!', detail, kind: 'gain', duration: 1650 }
}

/** Owns the timing transitions for final-lap and confirmed-position announcements. */
export class RaceHudAnnouncements {
	private readonly positions = new RaceHudPositionTracker()
	private lastLap: number | null = null
	private bannerUntil = 0

	reset(): void {
		this.positions.reset()
		this.lastLap = null
		this.bannerUntil = 0
	}

	update(snapshot: RaceSessionSnapshot, now: number): RaceHudAnnouncement | null {
		const telemetry = snapshot.telemetry
		const phase = telemetry.phase
		const racing = phase === 'running' && snapshot.state?.paused !== true && telemetry.elapsed >= 0.7
		const canAnnouncePosition = canAnnounceRacePosition(snapshot)
		const finalLap = racing && telemetry.routeKind !== 'point-to-point' && this.lastLap !== null &&
			telemetry.lap > this.lastLap && telemetry.lap + 1 === telemetry.totalLaps
		const positionChange = this.positions.update(
			telemetry.position, racing, canAnnouncePosition, now, now >= this.bannerUntil && !finalLap,
		)

		let announcement: RaceHudAnnouncement | null = null
		if (!racing) {
			this.bannerUntil = 0
		} else if (finalLap) {
			announcement = {
				label: 'THE DECIDING LAP', title: 'FINAL LAP!', detail: 'EVERY SECOND COUNTS',
				kind: 'lap', duration: 1450,
			}
		} else if (positionChange && now >= this.bannerUntil) {
			// Do not interrupt a visible animation; confirm only the rank that still holds.
			announcement = positionAnnouncement(positionChange, telemetry.vehicleCount)
		}
		if (announcement) this.bannerUntil = now + announcement.duration
		this.lastLap = telemetry.lap
		return announcement
	}

	isActive(now: number): boolean {
		return now < this.bannerUntil
	}
}
