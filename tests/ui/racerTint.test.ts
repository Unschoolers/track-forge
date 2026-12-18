import { describe, expect, it } from 'vitest'
import { racerSampleHue } from '@/ui/components/racerTint'

describe('racer artwork hue', () => {
	it.each([
		[[0, 0, 255, 255], 247],
		[[0, 255, 0, 255], 127],
		[[255, 255, 0, 255], 67],
		[[255, 0, 0, 255], 7],
	])('detects saturated artwork colors', (pixel, hue) => {
		expect(racerSampleHue(pixel)).toBe(hue)
	})

	it('ignores transparent, gray and skin pixels', () => {
		expect(
			racerSampleHue([0, 255, 0, 0, 120, 120, 120, 255, 200, 145, 100, 255]),
		).toBe(215)
		expect(racerSampleHue([200, 145, 100, 255, 0, 0, 255, 255])).toBe(247)
	})
})
