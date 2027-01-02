import type { GhostPose } from '@/application/race/ghostReplay'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { isCarId, type Vector2 } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import type { RoadPath } from '@/domain/track/pathBuilder'
import type { ArenaBounds } from '@/domain/party/arena'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import { ZONE_CELL_SIZE, type SceneryZones } from '@/domain/track/sceneryZones'
import { createUiSurface, element } from '@/ui/dom'
import { setAttributeIfChanged, setHiddenIfChanged } from '@/ui/screens/raceHudDom'

const SVG_NS = 'http://www.w3.org/2000/svg'
const VIEW_SIZE = 100
const MAP_PADDING = 6
const MAX_ROUTE_POINTS = 512

interface MapPoint extends Vector2 {}
interface Marker {
	readonly node: SVGCircleElement
	readonly positionTarget: SVGCircleElement | SVGGElement
	readonly heading?: SVGPathElement
}

function svgElement<K extends keyof SVGElementTagNameMap>(
	tag: K,
): SVGElementTagNameMap[K] {
	return document.createElementNS(SVG_NS, tag)
}

function finitePoint(point: Vector2): boolean {
	return Number.isFinite(point.x) && Number.isFinite(point.y)
}

function samplePoints(points: readonly MapPoint[]): readonly MapPoint[] {
	if (points.length <= MAX_ROUTE_POINTS) return points.filter(finitePoint)
	const stride = (points.length - 1) / (MAX_ROUTE_POINTS - 1)
	const sampled: MapPoint[] = []
	for (let index = 0; index < MAX_ROUTE_POINTS; index += 1) {
		const point = points[Math.round(index * stride)]
		if (point && finitePoint(point)) sampled.push(point)
	}
	return sampled
}

function mapProjection(
	points: readonly MapPoint[],
): (point: Vector2) => MapPoint {
	let minX = Infinity,
		maxX = -Infinity,
		minY = Infinity,
		maxY = -Infinity
	for (const point of points) {
		minX = Math.min(minX, point.x)
		maxX = Math.max(maxX, point.x)
		minY = Math.min(minY, point.y)
		maxY = Math.max(maxY, point.y)
	}
	const width = maxX - minX
	const height = maxY - minY
	const drawable = VIEW_SIZE - MAP_PADDING * 2
	const scale = Math.min(
		drawable / Math.max(width, 1),
		drawable / Math.max(height, 1),
	)
	const drawnWidth = width * scale
	const drawnHeight = height * scale
	const offsetX = (VIEW_SIZE - drawnWidth) / 2
	const offsetY = (VIEW_SIZE - drawnHeight) / 2
	return ({ x, y }) => ({
		x: Math.max(0, Math.min(VIEW_SIZE, offsetX + (x - minX) * scale)),
		y: Math.max(0, Math.min(VIEW_SIZE, offsetY + (y - minY) * scale)),
	})
}

export function createRaceMinimap(): {
	readonly element: HTMLElement
	update(snapshot: RaceSessionSnapshot, nearby: readonly GhostPose[]): void
} {
	const root = element('div', 'race-minimap')
	root.hidden = true
	let markerLayer: SVGGElement | undefined
	let playerLayer: SVGGElement | undefined
	let cachedPath: RoadPath | undefined
	let cachedRunId: number | undefined
	let project: ((point: Vector2) => MapPoint) | undefined
	const markers = new Map<string, Marker>()

	function clearMap(): void {
		if (root.childNodes.length > 0) root.replaceChildren()
		markerLayer = undefined
		playerLayer = undefined
		cachedPath = undefined
		cachedRunId = undefined
		project = undefined
		markers.clear()
	}

	function prepare(
		state: NonNullable<RaceSessionSnapshot['state']>,
		runId: number | undefined,
	): void {
		const path = state.path
		const { nextSvg, nextMarkerLayer, nextPlayerLayer, projection } =
			createMinimapLayers(path, state.startPathIndex, state.reversed)
		root.replaceChildren(nextSvg)
		markerLayer = nextMarkerLayer
		playerLayer = nextPlayerLayer
		cachedPath = path
		cachedRunId = runId
		project = projection
		markers.clear()
	}

	function updateMarker(
		key: string,
		kind: string,
		point: Vector2,
		angle?: number,
		car?: unknown,
	): void {
		if (!markerLayer || !playerLayer || !project || !finitePoint(point))
			return
		let marker = markers.get(key)
		if (!marker) {
			marker = createMinimapMarker(kind, markerLayer, playerLayer)
			markers.set(key, marker)
		}
		updateMarkerColor(marker, kind, car)
		positionMinimapMarker(marker, project(point), angle)
	}

	function update(
		snapshot: RaceSessionSnapshot,
		nearby: readonly GhostPose[],
	): void {
		const state = snapshot.state
		const path = state?.path
		if (!state || !path || path.points.length === 0) {
			setHiddenIfChanged(root, true)
			clearMap()
			return
		}
		if (path !== cachedPath || snapshot.runId !== cachedRunId)
			prepare(state, snapshot.runId)
		if (!project) {
			setHiddenIfChanged(root, true)
			return
		}
		setHiddenIfChanged(root, false)

		updateMinimapMarkers(state, nearby, snapshot.ghost, markers, updateMarker)
	}

	return { element: root, update }
}

function updateMarkerColor(marker: Marker, kind: string, car: unknown): void {
	if (kind === 'player') return
	if (isCarId(car)) setAttributeIfChanged(marker.node, 'style', `fill: ${CAR_SPECS[car].color}`)
	else if (marker.node.hasAttribute('style')) marker.node.removeAttribute('style')
}

function minimapSvg(label: string) {
	const nextSvg = svgElement('svg')
	nextSvg.setAttribute('viewBox', `0 0 ${VIEW_SIZE} ${VIEW_SIZE}`)
	nextSvg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
	nextSvg.setAttribute('role', 'img')
	nextSvg.setAttribute('aria-label', label)
	return nextSvg
}

// Group the generated cells by scenery type once, in the same coordinates as the road.
function arenaZones(cells: SceneryZones, project: ReturnType<typeof mapProjection>) {
	const layer = svgElement('g')
	const origin = project({ x: 0, y: 0 })
	const scale = project({ x: ZONE_CELL_SIZE, y: 0 }).x - origin.x
	layer.setAttribute('transform', `translate(${origin.x} ${origin.y}) scale(${scale})`)
	const paths = new Map<string, string>()
	for (const { x, y, kind } of cells) {
		paths.set(kind, `${paths.get(kind) ?? ''}M${x},${y}h1v1h-1Z`)
	}
	for (const [kind, commands] of paths) {
		const path = svgElement('path')
		path.setAttribute('data-zone', kind)
		path.setAttribute('d', commands)
		layer.append(path)
	}
	return layer
}

/** This map takes no peer positions. Only the local marker changes during play. */
export function createHideMinimap(bounds: ArenaBounds) {
	const root = createUiSurface('div', 'race-minimap hide-minimap hud-card', 'live')
	const project = mapProjection([{ x: bounds.left, y: bounds.top }, { x: bounds.right, y: bounds.bottom }])
	const svg = minimapSvg('Arena map with your car and direction')
	const road = svgElement('path')
	road.setAttribute('data-kind', 'route')
	const player = svgElement('g')
	const marker = createMinimapMarker('player', player, player)
	let cachedPath: RoadPath | undefined
	root.hidden = true
	root.append(svg)

	function update(snapshot: RaceSessionSnapshot) {
		const { state, track } = snapshot
		const car = state?.vehicles[0]
		if (!state || !track || !car?.player || !finitePoint(car)) {
			setHiddenIfChanged(root, true)
			return
		}
		if (cachedPath !== state.path) {
			cachedPath = state.path
			drawMinimapRoute(road, cachedPath, samplePoints(cachedPath.points), undefined, project)
			svg.replaceChildren(arenaZones(activeSceneryZones(track), project), road, player)
		}
		setHiddenIfChanged(root, false)
		positionMinimapMarker(marker, project(car), car.angle)
	}

	return { element: root, update }
}

function createMinimapLayers(
	path: RoadPath,
	startIndex: number,
	reversed: boolean,
) {
	const points = samplePoints(path.points)
	const branches = path.splits?.map(arm => samplePoints(arm.path.points))
	const projection = points.length > 0 ? mapProjection(branches ? points.concat(...branches) : points) : undefined
	const nextSvg = minimapSvg('Race minimap')
	const nextRoute = svgElement('path')
	nextRoute.setAttribute('data-kind', 'route')
	nextRoute.setAttribute('aria-hidden', 'true')
	drawMinimapRoute(nextRoute, path, points, branches, projection)
	const nextMarkerLayer = svgElement('g')
	nextMarkerLayer.setAttribute('aria-hidden', 'true')
	const nextPlayerLayer = svgElement('g')
	nextPlayerLayer.setAttribute('aria-hidden', 'true')
	const outline = svgElement('path')
	outline.setAttribute('data-kind', 'route-outline')
	outline.setAttribute('aria-hidden', 'true')
	outline.setAttribute('d', nextRoute.getAttribute('d') ?? '')
	nextSvg.append(outline, nextRoute)
	const finish = path.closed ? path.points[startIndex] : stageFinish(points, reversed)
	if (finish && projection && finitePoint(finish))
		nextSvg.append(createFinishMarker(projection(finish)))
	nextSvg.append(nextMarkerLayer, nextPlayerLayer)
	return { nextSvg, nextMarkerLayer, nextPlayerLayer, projection }
}

function createFinishMarker(point: MapPoint): SVGGElement {
	const flag = svgElement('g')
	flag.setAttribute('data-kind', 'finish')
	flag.setAttribute('aria-hidden', 'true')
	flag.setAttribute(
		'transform',
		`translate(${point.x.toFixed(2)} ${point.y.toFixed(2)})`,
	)
	const background = svgElement('rect')
	background.setAttribute('x', '-4')
	background.setAttribute('y', '-3')
	background.setAttribute('width', '8')
	background.setAttribute('height', '6')
	background.setAttribute('fill', '#fff')
	background.setAttribute('stroke', '#111820')
	background.setAttribute('stroke-width', '1')
	flag.append(background)
	for (const [x, y] of [
		[-4, -3],
		[0, -3],
		[-2, 0],
		[2, 0],
	]) {
		const square = svgElement('rect')
		square.setAttribute('x', String(x))
		square.setAttribute('y', String(y))
		square.setAttribute('width', '2')
		square.setAttribute('height', '3')
		square.setAttribute('fill', '#111820')
		flag.append(square)
	}
	return flag
}

function createMinimapMarker(
	kind: string,
	markerLayer: SVGGElement,
	playerLayer: SVGGElement,
): Marker {
	let heading: SVGPathElement | undefined
	if (kind === 'player') {
		heading = svgElement('path')
		heading.setAttribute('d', 'M 1,-4 L 13,0 L 1,4 Z')
		heading.setAttribute('data-kind', 'heading')
		heading.setAttribute('data-map-heading', '')
		heading.setAttribute('aria-hidden', 'true')
		heading.setAttribute('visibility', 'hidden')
	}
	const node = svgElement('circle')
	node.setAttribute('data-kind', kind)
	if (kind === 'player') node.setAttribute('data-map-player', '')
	node.setAttribute('aria-hidden', 'true')
	node.setAttribute(
		'r',
		kind === 'player' ? '4' : kind === 'ghost' ? '2.7' : '2.4',
	)
	const layer = kind === 'player' ? playerLayer : markerLayer
	// Move the player circle and its heading as one rigid marker, while rivals
	// need only one translation rather than independent cx and cy mutations.
	if (heading) {
		const group = svgElement('g')
		group.append(heading, node)
		layer.append(group)
		return { node, positionTarget: group, heading }
	}
	layer.append(node)
	return { node, positionTarget: node }
}

function positionMinimapMarker(
	marker: Marker,
	mapped: MapPoint,
	angle?: number,
): void {
	const translation = `translate(${mapped.x.toFixed(2)} ${mapped.y.toFixed(2)})`
	let transform = translation
	if (marker.heading) {
		const visible = angle !== undefined && Number.isFinite(angle)
		if (visible) {
			const degrees = (angle * 180) / Math.PI
			transform = `${translation} rotate(${degrees.toFixed(2)})`
		}
		setAttributeIfChanged(marker.heading, 'visibility', visible ? 'visible' : 'hidden')
	}
	setAttributeIfChanged(marker.positionTarget, 'transform', transform)
}

function updateMinimapMarkers(
	state: NonNullable<RaceSessionSnapshot['state']>,
	nearby: readonly GhostPose[],
	ghost: RaceSessionSnapshot['ghost'],
	markers: Map<string, Marker>,
	updateMarker: (
		key: string,
		kind: string,
		point: Vector2,
		angle?: number,
		car?: unknown,
	) => void,
): void {
	const present = new Set<string>()
	for (const vehicle of state.vehicles) {
		const key = `vehicle:${vehicle.id}`
		if (!finitePoint(vehicle)) continue
		present.add(key)
		updateMarker(
			key,
			vehicle.player ? 'player' : 'vehicle',
			vehicle,
			vehicle.player ? vehicle.angle : undefined,
			vehicle.car,
		)
	}
	nearby.forEach((pose, index) => {
		const key = `nearby:${index}`
		if (!finitePoint(pose)) return
		present.add(key)
		updateMarker(key, 'nearby', pose, undefined, pose.car)
	})
	if (ghost && finitePoint(ghost)) {
		present.add('ghost:saved')
		updateMarker('ghost:saved', 'ghost', ghost)
	}
	for (const [key, marker] of markers) {
		if (present.has(key)) continue
		marker.positionTarget.remove()
		markers.delete(key)
	}
}

function stageFinish(points: ReturnType<typeof samplePoints>, reversed: boolean) {
	return reversed ? points[0] : points.at(-1)
}

function drawMinimapRoute(nextRoute: SVGPathElement, path: RoadPath, points: readonly MapPoint[],
	branches: readonly (readonly MapPoint[])[] | undefined, projection: ReturnType<typeof mapProjection> | undefined) {
	if (points.length > 0 && projection) {
		const commandsFor = (route: typeof points) => route.map((point, index) => {
			const mapped = projection(point)
			return `${index === 0 ? 'M' : 'L'}${mapped.x.toFixed(2)},${mapped.y.toFixed(2)}`
		})
		const commands = commandsFor(points)
		if (path.closed && points.length > 2) commands.push('Z')
		for (const branch of branches ?? []) commands.push(...commandsFor(branch))
		nextRoute.setAttribute('d', commands.join(' '))
	} else {
		nextRoute.setAttribute('d', '')
	}
}
