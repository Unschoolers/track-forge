// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import type { GhostPose } from '@/application/race/ghostReplay'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createRaceMinimap } from '@/ui/components/raceMinimap'

function pose(x: number, y: number, car: GhostPose['car'] = 'red'): GhostPose {
	return { t: 0, x, y, angle: 0, z: 0, structureRunId: null, car }
}

function snapshot(
	overrides: Partial<RaceSessionSnapshot> = {},
): RaceSessionSnapshot {
	const track = createStarterTrack(asTrackId('minimap'), 3)
	const path = new TrackGeometryService().get(track).path
	return {
		runId: 1,
		track,
		setup: null,
		state: {
			path,
			vehicles: [
				{ id: 'player', player: true, x: 20, y: 30, finishedAt: null },
				{ id: 'rival', player: false, x: 45, y: 60, finishedAt: null },
				{ id: 'finished', player: false, x: 80, y: 90, finishedAt: 5 },
			],
		} as never,
		standings: [],
		result: null,
		telemetry: {} as never,
		...overrides,
	}
}

function raceState(
	value: RaceSessionSnapshot,
): NonNullable<RaceSessionSnapshot['state']> {
	if (!value.state) throw new Error('Expected a race state')
	return value.state
}

function requiredElement<T extends Element>(value: T | null, label: string): T {
	if (!value) throw new Error(`Expected ${label}`)
	return value
}

function markerTransform(marker: Element): string {
	const target = marker.hasAttribute('data-map-player') ? marker.parentElement : marker
	return target?.getAttribute('transform') ?? ''
}

function markerPosition(marker: Element): [number, number] {
	const position = markerTransform(marker).match(/^translate\(([-\d.]+) ([-\d.]+)\)/)
	if (!position) throw new Error('Expected a minimap marker translation')
	return [Number(position[1]), Number(position[2])]
}

describe('race minimap', () => {
	it('shows a static route and distinct player and active AI markers at world positions', () => {
		const minimap = createRaceMinimap()
		expect(minimap.element.classList.contains('race-minimap')).toBe(true)
		expect(minimap.element.hidden).toBe(true)
		minimap.update(snapshot(), [])

		expect(minimap.element.querySelector('svg')).not.toBeNull()
		expect(minimap.element.querySelector('[data-kind="player"]')).not.toBeNull()
		expect(
			minimap.element.querySelector('[data-kind="vehicle"]'),
		).not.toBeNull()
		expect(
			minimap.element.querySelectorAll('[data-kind="vehicle"]'),
		).toHaveLength(2)
		const player = requiredElement(minimap.element.querySelector('[data-map-player]'), 'player')
		expect(markerPosition(player)[0]).not.toBe(20)
	})

	it('includes nearby poses and a saved ghost, then hides stale markers when absent', () => {
		const minimap = createRaceMinimap()
		minimap.update({ ...snapshot(), ghost: pose(70, 30) }, [pose(30, 70)])
		expect(minimap.element.querySelector('[data-kind="nearby"]')).not.toBeNull()
		expect(minimap.element.querySelector('[data-kind="ghost"]')).not.toBeNull()

		minimap.update(snapshot(), [])
		expect(minimap.element.querySelector('[data-kind="nearby"]')).toBeNull()
		expect(minimap.element.querySelector('[data-kind="ghost"]')).toBeNull()
	})

	it('reuses marker elements, clamps off-map positions, and resets markers for a new run', () => {
		const minimap = createRaceMinimap()
		const initial = snapshot()
		minimap.update(initial, [])
		const player = minimap.element.querySelector('[data-kind="player"]')
		const route = minimap.element.querySelector('[data-kind="route"]')
		const nextState = {
			...initial.state,
			vehicles: [
				{ id: 'player', player: true, x: 1e9, y: -1e9, finishedAt: null },
			],
		}
		minimap.update({ ...initial, state: nextState as never }, [])
		expect(minimap.element.querySelector('[data-kind="player"]')).toBe(player)
		expect(minimap.element.querySelector('[data-kind="route"]')).toBe(route)
		expect(markerPosition(requiredElement(player, 'player'))).toEqual([100, 0])

		minimap.update({ ...initial, runId: 2 }, [])
		expect(minimap.element.querySelector('[data-kind="player"]')).not.toBe(
			player,
		)
	})

	it('keeps world Y orientation, paints the player over rivals, and drops invalid stale poses', () => {
		const minimap = createRaceMinimap()
		const base = snapshot()
		const path = {
			...raceState(base).path,
			closed: false,
			points: [
				{ x: 0, y: 0 },
				{ x: 10, y: 0 },
				{ x: 10, y: 10 },
				{ x: 0, y: 10 },
			],
		}
		const state = {
			...base.state,
			path,
			vehicles: [
				{ id: 'player', player: true, x: 5, y: 10, finishedAt: null },
				{ id: 'rival', player: false, x: 5, y: 0, finishedAt: null },
			],
		}
		minimap.update({ ...base, state: state as never }, [])
		const svg = requiredElement(
			minimap.element.querySelector('svg'),
			'minimap SVG',
		)
		const player = requiredElement(
			svg.querySelector('[data-map-player]'),
			'player marker',
		)
		const rival = requiredElement(
			svg.querySelector('[data-kind="vehicle"]'),
			'rival marker',
		)
		expect(markerPosition(player)).toEqual([50, 94])
		expect(markerPosition(rival)).toEqual([50, 6])
		expect(player.parentElement?.parentElement).toBe(svg.lastElementChild)
		expect(player.parentElement?.lastElementChild).toBe(player)

		minimap.update({ ...base, state: state as never }, [pose(8, 4)])
		expect(player.parentElement?.parentElement).toBe(svg.lastElementChild)
		expect(player.parentElement?.lastElementChild).toBe(player)

		minimap.update(
			{
				...base,
				state: {
					...state,
					vehicles: [{ ...state.vehicles[0], x: Number.NaN }],
				} as never,
			},
			[],
		)
		expect(minimap.element.querySelector('[data-map-player]')).toBeNull()
		expect(minimap.element.querySelector('[data-map-heading]')).toBeNull()
	})

	it('tracks the player heading in world radians and hides stale or invalid heading only', () => {
		const minimap = createRaceMinimap()
		const base = snapshot()
		const baseState = raceState(base)
		const path = {
			...baseState.path,
			closed: false,
			points: [
				{ x: 0, y: 0 },
				{ x: 10, y: 0 },
				{ x: 10, y: 10 },
				{ x: 0, y: 10 },
			],
		}
		const player = { id: 'player', player: true, x: 5, y: 5, finishedAt: null }
		const updatePlayer = (angle: number | undefined) =>
			minimap.update(
				{
					...base,
					state: {
						...baseState,
						path,
						vehicles: [
							{ ...player, ...(angle === undefined ? {} : { angle }) },
						],
					} as never,
				},
				[],
			)

		updatePlayer(0)
		const marker = requiredElement(
			minimap.element.querySelector('[data-map-player]'),
			'player marker',
		)
		const heading = requiredElement(
			minimap.element.querySelector('[data-map-heading]'),
			'heading indicator',
		)
		const translation = 'translate(50.00 50.00)'
		expect(heading.getAttribute('d')).toBe('M 1,-4 L 13,0 L 1,4 Z')
		expect(markerTransform(marker)).toBe(
			`${translation} rotate(0.00)`,
		)

		updatePlayer(Math.PI / 2)
		expect(minimap.element.querySelector('[data-map-heading]')).toBe(heading)
		expect(markerTransform(marker)).toBe(
			`${translation} rotate(90.00)`,
		)

		const target = requiredElement(marker.parentElement, 'player marker group')
		const writes = vi.spyOn(target, 'setAttribute')
		updatePlayer(Math.PI / 2)
		expect(writes).not.toHaveBeenCalled()
		updatePlayer(Number.NaN)
		expect(markerTransform(marker)).toBe(translation)
		expect(writes).toHaveBeenCalledExactlyOnceWith('transform', translation)
		expect(heading.getAttribute('visibility')).toBe('hidden')
		expect(minimap.element.querySelector('[data-map-player]')).toBe(marker)
		updatePlayer(undefined)
		expect(heading.getAttribute('visibility')).toBe('hidden')

		minimap.update({ ...base, state: null }, [])
		expect(minimap.element.querySelector('[data-map-heading]')).toBeNull()
	})

	it('draws the route outline behind the same cached track geometry', () => {
		const minimap = createRaceMinimap()
		const base = snapshot()
		minimap.update(base, [])
		const outline = requiredElement(
			minimap.element.querySelector('[data-kind="route-outline"]'),
			'route outline',
		)
		const route = requiredElement(
			minimap.element.querySelector('[data-kind="route"]'),
			'route',
		)
		expect(outline.getAttribute('d')).toBe(route.getAttribute('d'))
		expect(outline.nextElementSibling).toBe(route)
		minimap.update(base, [])
		expect(minimap.element.querySelector('[data-kind="route-outline"]')).toBe(
			outline,
		)
	})

	it('uses car colors for nearby opponents', () => {
		const minimap = createRaceMinimap()
		minimap.update(snapshot(), [pose(30, 70, 'red')])
		const marker = requiredElement(
			minimap.element.querySelector('[data-kind="nearby"]'),
			'nearby marker',
		)
		expect(marker.getAttribute('style')).toMatch(/^fill: #/)
	})

	it('adds a cached finish marker to a circuit with an authored start index', () => {
		const minimap = createRaceMinimap()
		const base = snapshot()
		const state = { ...raceState(base), startPathIndex: 0 }
		minimap.update({ ...base, state }, [])
		const finish = minimap.element.querySelector('[data-kind="finish"]')
		expect(finish?.querySelectorAll('rect')).toHaveLength(5)
		minimap.update({ ...base, state }, [])
		expect(minimap.element.querySelector('[data-kind="finish"]')).toBe(finish)
	})

	it('preserves open routes and hides the map without state', () => {
		const minimap = createRaceMinimap()
		const closed = snapshot()
		minimap.update(closed, [])
		expect(
			minimap.element
				.querySelector('[data-kind="route"]')
				?.getAttribute('d')
				?.endsWith('Z'),
		).toBe(true)

		const closedState = raceState(closed)
		const openPath = { ...closedState.path, closed: false }
		minimap.update(
			{ ...closed, state: { ...closedState, path: openPath } as never },
			[],
		)
		const route = minimap.element.querySelector('[data-kind="route"]')
		expect(route?.getAttribute('d')?.endsWith('Z')).toBe(false)

		minimap.update({ ...closed, state: null }, [])
		expect(minimap.element.querySelector('svg')).toBeNull()
		expect(minimap.element.hidden).toBe(true)
	})

	it('caps the static SVG route at 512 sampled points', () => {
		const minimap = createRaceMinimap()
		const base = snapshot()
		const points = Array.from({ length: 4096 }, (_, index) => ({
			x: index,
			y: index % 17,
		}))
		let indexedReads = 0
		const sampledSource = new Proxy(points, {
			get(target, key, receiver) {
				if (typeof key === 'string' && /^\d+$/.test(key)) indexedReads += 1
				return Reflect.get(target, key, receiver)
			},
		})
		const baseState = raceState(base)
		const path = { ...baseState.path, points: sampledSource, closed: false }
		minimap.update(
			{ ...base, state: { ...baseState, path, vehicles: [] } as never },
			[],
		)
		const route = minimap.element.querySelector('[data-kind="route"]')
		expect(route?.getAttribute('d')?.match(/[ML]/g)).toHaveLength(512)
		expect(indexedReads).toBe(512)
	})

	it('has an accessible label and handles degenerate or non-finite path coordinates', () => {
		const minimap = createRaceMinimap()
		const base = snapshot()
		const baseState = raceState(base)
		const path = {
			...baseState.path,
			closed: true,
			points: [
				{ x: 3, y: 3 },
				{ x: 3, y: 3 },
				{ x: Number.NaN, y: 0 },
			],
		}
		minimap.update(
			{ ...base, state: { ...baseState, path, vehicles: [] } as never },
			[],
		)
		expect(
			minimap.element.querySelector('svg')?.getAttribute('aria-label'),
		).toBe('Race minimap')
		expect(
			minimap.element.querySelector('[data-kind="route"]')?.getAttribute('d'),
		).toMatch(/^M[\d.-]+,[\d.-]+/)
		expect(minimap.element.querySelector('[data-kind="player"]')).toBeNull()
	})
})

it('draws the hand-drawn branch as a second subpath without a diagonal connector', async () => {
	const { splitStage } = await import('../fixtures/splitStage')
	const track = splitStage()
	const path = new TrackGeometryService().get(track).path
	const minimap = createRaceMinimap()
	minimap.update(snapshot({ track, state: { ...raceState(snapshot()), path } }), [])
	const route = minimap.element.querySelector('[data-kind="route"]')?.getAttribute('d')
	expect(route?.match(/M/g)).toHaveLength(2)
	expect(route).not.toContain('Z')
})
