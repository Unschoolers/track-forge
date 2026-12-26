import { formatRaceTime } from '@/ui/format'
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

function positionAnnouncement(positionChange: ConfirmedPositionChange): RaceHudAnnouncement {
	const { position: nextPosition, gained } = positionChange
	const count = Math.abs(gained)
	const detail = `${count} PLACE${count === 1 ? '' : 'S'} ${gained > 0 ? 'GAINED' : 'LOST'}`
	return gained > 0
		? {
			label: nextPosition === 1 ? 'YOU OWN THE FRONT' : 'NICE MOVE',
			title: nextPosition === 1 ? 'LEAD TAKEN!' : 'OVERTAKE!', detail,
			kind: nextPosition === 1 ? 'lead' : 'gain', duration: 1650,
		}
		: { label: 'FIGHT BACK', title: 'YOU GOT PASSED!', detail, kind: 'loss', duration: 1400 }
}

function lapAnnouncement({ lap, totalLaps, lastLapTime }: RaceSessionSnapshot['telemetry']): RaceHudAnnouncement {
	const finalLap = lap + 1 === totalLaps
	return {
		label: finalLap ? 'FINAL LAP' : 'LAP COMPLETE',
		title: finalLap ? 'FINAL LAP!' : `LAP ${lap + 1}`,
		detail: lastLapTime == null ? `LAP ${lap + 1} / ${totalLaps}` : `LAST ${formatRaceTime(lastLapTime)}`,
		kind: 'lap',
		duration: finalLap ? 1450 : 1150,
	}
}

function canAnnouncePosition(snapshot: RaceSessionSnapshot): boolean {
	const { telemetry, setup } = snapshot
	return telemetry.vehicleCount > 1 && Boolean(
		((setup?.mode ?? 'normal') === 'normal' || (setup?.mode === 'nearby' && telemetry.positionKnown))
	)
}

function crossedLap(telemetry: RaceSessionSnapshot['telemetry'], lastLap: number | null, racing: boolean): boolean {
	return racing && telemetry.routeKind !== 'point-to-point' && lastLap !== null &&
		telemetry.lap === lastLap + 1 && telemetry.lap < telemetry.totalLaps
}

/** Owns the timing transitions for lap and confirmed-position announcements. */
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
		if (snapshot.setup?.cupTraining) {
			this.reset()
			return null
		}
		const telemetry = snapshot.telemetry
		const phase = telemetry.phase
		const racing = phase === 'running' && snapshot.state?.paused !== true && telemetry.elapsed >= 0.7
		const lapCrossed = crossedLap(telemetry, this.lastLap, racing)
		const positionChange = this.positions.update(
			telemetry.position, racing, canAnnouncePosition(snapshot), now, now >= this.bannerUntil && !lapCrossed,
		)

		let announcement: RaceHudAnnouncement | null = null
		if (!racing) {
			this.bannerUntil = 0
		} else if (lapCrossed) {
			announcement = lapAnnouncement(telemetry)
		} else if (positionChange && now >= this.bannerUntil) {
			// Do not interrupt a visible animation; confirm only the rank that still holds.
			announcement = positionAnnouncement(positionChange)
		}
		if (announcement) this.bannerUntil = now + announcement.duration
		this.lastLap = telemetry.lap
		return announcement
	}

	isActive(now: number): boolean {
		return now < this.bannerUntil
	}
}
