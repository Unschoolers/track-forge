// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createEditorState } from '@/domain/editor/editorState'
import type { RoadDecorationBrush } from '@/domain/track/roadDecoration'
import type { SceneryZones } from '@/domain/track/sceneryZones'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { decorationChoicesForEnvironment } from '@/presentation/environments/zones'
import { createEditorContextDock } from '@/ui/editor/editorContextDock'

function decorationDock(
	environmentId: TrackEnvironmentId,
	decoration: RoadDecorationBrush,
	sceneryZones: SceneryZones = [],
) {
	const editor = createEditorState([], [], undefined, undefined, {
		environmentId,
		...(environmentId === 'desert'
			? { desertAppearance: { sceneryZones } }
			: { sceneryZones }),
	})
	const dock = createEditorContextDock(
		{
			editor,
			editorUi: {
				tool: 'decorate',
				surface: 'street',
				structure: 'surface',
				decoration,
				terrainBrush: { mode: 'ground', radius: 48 },
				grid: false, cameraRequest: null, selectedCrossing: null, selectedPoint: null,
			} as const,
		},
		{
			texture: vi.fn(),
			zone: vi.fn(),
			surface: vi.fn(),
			decoration: vi.fn(),
			structure: vi.fn(),
			terrainMode: vi.fn(),
			terrainRadius: vi.fn(),
			scenery: vi.fn(),
		},
	)
	return dock
}

describe('environment road decoration controls', () => {
	it('keeps Lines and Edges available and omits City outside Cityscape', () => {
		for (const environment of ['grass', 'desert', 'kids-room'] as const) {
			const dock = decorationDock(environment, 'crosswalk')
			expect(
				dock.querySelector('[data-action="decorations-lines"]'),
			).not.toBeNull()
			expect(
				dock.querySelector('[data-action="decorations-edges"]'),
			).not.toBeNull()
			expect(dock.querySelector('[data-action="decorations-city"]')).toBeNull()
			expect(
				dock.querySelector('[data-action="decorations-details"]'),
			).toBeNull()
			expect(
				dock.querySelector('[data-action="decoration-erase"]'),
			).not.toBeNull()
			expect(dock.dataset.layout).toBe('two-row')
		}
	})

	it('shows City only on Cityscape and falls back to the first permitted brush', () => {
		const dock = decorationDock('cityscape', 'bus-stop')
		expect(
			dock
				.querySelector('[data-action="decorations-city"]')
				?.getAttribute('aria-pressed'),
		).toBe('true')
		expect(
			dock
				.querySelector('[data-action="decoration-bus-stop"]')
				?.getAttribute('aria-pressed'),
		).toBe('true')

		const meadow = decorationDock('grass', 'bus-stop')
		expect(
			meadow
				.querySelector('[data-action="decoration-crosswalk"]')
				?.getAttribute('aria-pressed'),
		).toBe('true')
		expect(
			meadow.querySelector('[data-action="decoration-bus-stop"]'),
		).toBeNull()
	})

	it('labels zone-enabled non-city choices Details', () => {
		const zones = [
			{ x: 0, y: 0, kind: 'desert-route' as const, density: 80, seed: 0 },
		]
		expect(decorationChoicesForEnvironment('desert', zones)).toContain(
			'patches',
		)
		const desert = decorationDock('desert', 'patches', zones)
		expect(
			desert.querySelector('[data-action="decorations-details"]'),
		).not.toBeNull()
		expect(desert.querySelector('[data-action="decorations-city"]')).toBeNull()
		expect(
			desert.querySelector('[data-action="decoration-patches"]'),
		).not.toBeNull()
	})
})
