import type { SurfaceId } from '@/domain/model'
import type { DriftBoostSnapshot } from '@/domain/race/driftBoost'
import type { SoundSamples } from './soundSamples'

type Surface = SurfaceId | 'grass'
type SurfaceLoop = 'asphalt' | 'grit' | 'ice'

const SURFACE_LOOPS: Readonly<Record<SurfaceId, SurfaceLoop>> = {
	street: 'asphalt',
	dirt: 'grit',
	ice: 'ice',
}

const SURFACE_GAIN: Readonly<Record<SurfaceLoop, number>> = {
	asphalt: 0.025,
	grit: 0.091,
	ice: 0.033,
}
const SLIDE_WEIGHT: Readonly<Record<Surface, number>> = {
	street: 1,
	dirt: 0.55,
	grass: 0.4,
	ice: 0.35,
}
const ICE_SLIP_GAIN = 0.022
const SLIDE_GAIN = 0.064
const CHARGE_SECONDS = 1.24
const MIN_CHARGE_RATE = 0.25
const MAX_CHARGE_RATE = 3
const MIN_SURFACE_RATE = 0.75
const SURFACE_RATE_RANGE = 0.6
// Allow several simulation ticks between feedback frames before treating a return as interruption.
const EARLY_RETURN_TICKS = 12

function unit(value: number): number {
	return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
}

function surfaceRate(speed: number): number {
	return MIN_SURFACE_RATE + speed * SURFACE_RATE_RANGE
}

/** Owns the sampled contact and drift cues. The caller supplies authoritative race state. */
export class RaceSoundLayers {
	private contact: SurfaceLoop | undefined
	private slidePlaying = false
	private iceSlip = 0
	private previousBoost: DriftBoostSnapshot | undefined
	private chargePlaying = false

	constructor(private readonly samples: Pick<SoundSamples, 'play' | 'loop' | 'stop'>) {}

	surface(surface: Surface, speedRatio: number): boolean {
		const speed = unit(speedRatio)
		const loop = surface === 'grass' ? undefined : SURFACE_LOOPS[surface]
		if (this.contact && this.contact !== loop)
			this.samples.loop(this.contact, 0, 1)
		this.contact = loop
		if (loop !== 'ice') this.iceSlip = 0
		if (!loop) return speed === 0
		const slipGain = loop === 'ice' ? this.iceSlip * ICE_SLIP_GAIN : 0
		return this.samples.loop(
			loop,
			speed * (SURFACE_GAIN[loop] + slipGain),
			surfaceRate(speed),
		)
	}

	slip(strength: number, speedRatio: number, surface: Surface): boolean {
		const speed = unit(speedRatio)
		const slip = unit(strength) * speed
		// The next contact update incorporates this slip, keeping one ice update per frame.
		this.iceSlip = surface === 'ice' ? unit(strength) : 0
		if (slip === 0) {
			if (this.slidePlaying) this.samples.loop('slide', 0, 1)
			this.slidePlaying = false
			return true
		}
		const available = this.samples.loop(
			'slide',
			slip * SLIDE_GAIN * SLIDE_WEIGHT[surface],
			surfaceRate(speed),
		)
		this.slidePlaying = available
		return available
	}

	boost(state: DriftBoostSnapshot | undefined): void {
		if (!state) {
			if (this.previousBoost || this.chargePlaying) this.resetBoost()
			return
		}
		const previous = this.previousBoost
		if (
			previous?.phase === 'active' &&
			state.phase !== 'active' &&
			previous.remainingTicks > EARLY_RETURN_TICKS
		) {
			this.samples.stop('boost-release')
		}
		if (state.phase === 'charging') this.updateCharge(state, previous)
		else this.stopCharge()
		if (
			state.phase === 'ready' &&
			previous?.phase === 'charging' &&
			previous.charge < 1
		) {
			this.samples.play('boost-ready')
		}
		this.previousBoost = state
	}

	ignition(): boolean {
		this.stopCharge()
		this.samples.stop('boost-ready')
		return this.samples.play('boost-release')
	}

	reset(): void {
		if (this.contact) this.samples.loop(this.contact, 0, 1)
		if (this.slidePlaying) this.samples.loop('slide', 0, 1)
		this.contact = undefined
		this.slidePlaying = false
		this.iceSlip = 0
		this.resetBoost()
	}

	private updateCharge(
		state: DriftBoostSnapshot,
		previous: DriftBoostSnapshot | undefined,
	): void {
		const charge = unit(state.charge)
		// A feedback frame may contain no simulation ticks. Keep the current voice then.
		if (
			this.chargePlaying &&
			state.continuousDriftSeconds !== undefined &&
			state.continuousDriftSeconds > 0 &&
			state.continuousDriftSeconds === previous?.continuousDriftSeconds &&
			charge === previous.charge
		)
			return
		if (charge <= unit(previous?.charge ?? charge)) {
			this.stopCharge()
			return
		}
		if (!this.chargePlaying) {
			const rate = chargeRate(state, previous)
			this.chargePlaying = this.samples.play('boost-charge', {
				offset: charge * CHARGE_SECONDS,
				rate,
			})
		}
	}

	private stopCharge(): void {
		if (this.chargePlaying) this.samples.stop('boost-charge')
		this.chargePlaying = false
	}

	private resetBoost(): void {
		this.stopCharge()
		this.samples.stop('boost-ready')
		this.samples.stop('boost-release')
		this.previousBoost = undefined
	}
}

function chargeRate(
	state: DriftBoostSnapshot,
	previous: DriftBoostSnapshot | undefined,
): number {
	const elapsed =
		(state.continuousDriftSeconds ?? 0) -
		(previous?.continuousDriftSeconds ?? 0)
	if (!previous || elapsed <= 0) return 1
	const rate = ((state.charge - previous.charge) / elapsed) * CHARGE_SECONDS
	return Math.max(MIN_CHARGE_RATE, Math.min(MAX_CHARGE_RATE, rate))
}
