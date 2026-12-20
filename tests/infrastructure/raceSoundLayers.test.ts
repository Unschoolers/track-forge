import { describe, expect, it, vi } from 'vitest'
import type { DriftBoostSnapshot } from '@/domain/race/driftBoost'
import { RaceSoundLayers } from '@/infrastructure/feedback/raceSoundLayers'

function setup() {
	const samples = {
		loop: vi.fn(() => true),
		play: vi.fn(() => true),
		stop: vi.fn(),
	}
	return {
		samples,
		layers: new RaceSoundLayers(samples),
	}
}

function boost(
	phase: DriftBoostSnapshot['phase'],
	charge: number,
	remainingTicks = 0,
): DriftBoostSnapshot {
	return { phase, charge, remainingTicks }
}

describe('race sound layers', () => {
	it('crossfades contact loops and leaves grass to the fallback', () => {
		const { samples, layers } = setup()
		expect(layers.surface('street', 0.5)).toBe(true)
		expect(samples.loop).toHaveBeenLastCalledWith('asphalt', 0.0125, 1.05)
		layers.surface('dirt', 1)
		expect(samples.loop).toHaveBeenCalledWith('asphalt', 0, 1)
		expect(samples.loop).toHaveBeenLastCalledWith('grit', 0.091, 1.35)
		expect(layers.surface('grass', 0.5)).toBe(false)
		expect(samples.loop).toHaveBeenLastCalledWith('grit', 0, 1)
		expect(layers.surface('grass', 0)).toBe(true)
	})

	it('uses slip and speed to mix the slide and ice scrape', () => {
		const { samples, layers } = setup()
		layers.surface('ice', 1)
		expect(layers.slip(1, 1, 'ice')).toBe(true)
		layers.surface('ice', 1)
		expect(samples.loop).toHaveBeenCalledWith('ice', 0.055, 1.35)
		expect(samples.loop).toHaveBeenCalledWith('slide', 0.064 * 0.35, 1.35)
		layers.slip(0, 1, 'ice')
		layers.surface('ice', 1)
		expect(samples.loop).toHaveBeenLastCalledWith('ice', 0.033, 1.35)
		expect(samples.loop).toHaveBeenCalledWith('slide', 0, 1)
	})

	it('returns unavailable samples to the caller for synthesized fallback', () => {
		const { samples, layers } = setup()
		samples.loop.mockReturnValue(false)
		expect(layers.surface('street', 0.5)).toBe(false)
		expect(layers.slip(0.5, 0.5, 'street')).toBe(false)
		expect(layers.slip(1, 0, 'street')).toBe(true)
	})

	it('starts charge only while progress increases and resumes at the current charge', () => {
		const { samples, layers } = setup()
		layers.boost(boost('charging', 0))
		layers.boost(boost('charging', 0.25))
		expect(samples.play).toHaveBeenCalledExactlyOnceWith('boost-charge', {
			offset: 0.25 * 1.24,
			rate: 1,
		})
		layers.boost(boost('charging', 0.5))
		expect(samples.play).toHaveBeenCalledTimes(1)
		layers.boost(boost('charging', 0.5))
		expect(samples.stop).toHaveBeenCalledWith('boost-charge')
		layers.boost(boost('charging', 0.75))
		expect(samples.play).toHaveBeenLastCalledWith('boost-charge', {
			offset: 0.75 * 1.24,
			rate: 1,
		})
	})

	it('uses simulation drift time for the charge rate and ignores frames without ticks', () => {
		const { samples, layers } = setup()
		layers.boost({ ...boost('charging', 0), continuousDriftSeconds: 0.2 })
		const charging = {
			...boost('charging', 0.01),
			continuousDriftSeconds: 0.22,
		}
		layers.boost(charging)
		expect(samples.play).toHaveBeenLastCalledWith('boost-charge', {
			offset: 0.01 * 1.24,
			rate: expect.closeTo(0.62),
		})
		layers.boost(charging)
		expect(samples.stop).not.toHaveBeenCalledWith('boost-charge')
		layers.boost({ ...charging, continuousDriftSeconds: 0 })
		expect(samples.stop).toHaveBeenCalledWith('boost-charge')
	})

	it('plays ready once and does not replay it on resume', () => {
		const { samples, layers } = setup()
		layers.boost(boost('charging', 0.8))
		layers.boost(boost('ready', 1))
		layers.boost(boost('ready', 1))
		expect(samples.play).toHaveBeenCalledExactlyOnceWith('boost-ready')
		layers.reset()
		samples.play.mockClear()
		layers.boost(boost('ready', 1))
		expect(samples.play).not.toHaveBeenCalled()
	})

	it('keeps a natural release tail and cuts an interrupted boost', () => {
		const { samples, layers } = setup()
		layers.boost(boost('active', 0, 59))
		expect(layers.ignition()).toBe(true)
		expect(samples.play).toHaveBeenLastCalledWith('boost-release')
		samples.stop.mockClear()
		layers.boost(boost('active', 0, 5))
		layers.boost(boost('returning', 0, 24))
		expect(samples.stop).not.toHaveBeenCalledWith('boost-release')
		layers.boost(boost('active', 0, 40))
		layers.boost(boost('returning', 0, 24))
		expect(samples.stop).toHaveBeenCalledWith('boost-release')
	})

	it('silences all owned voices on reset and leaves missing ignition to fallback', () => {
		const { samples, layers } = setup()
		layers.surface('street', 1)
		layers.slip(1, 1, 'street')
		layers.boost(boost('charging', 0))
		layers.boost(boost('charging', 0.2))
		layers.reset()
		expect(samples.loop).toHaveBeenCalledWith('asphalt', 0, 1)
		expect(samples.loop).toHaveBeenCalledWith('slide', 0, 1)
		expect(samples.stop).toHaveBeenCalledWith('boost-charge')
		expect(samples.stop).toHaveBeenCalledWith('boost-ready')
		expect(samples.stop).toHaveBeenCalledWith('boost-release')
		samples.play.mockReturnValue(false)
		expect(layers.ignition()).toBe(false)
	})
})
