import type { Track } from '@/domain/model'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { validateTrack } from '@/domain/track/trackValidation'

/** Bound compilation work before expanding externally supplied geometry. */
export function prepareLinePath(track: Track): RoadPath {
	if (track.points.length > 2000)
		throw new Error(`${track.name}: Calibration control-point budget exceeded (2000)`)
	// Matched physics runs this harness against both engines. Zero length stops
	// validation after authored controls, before expanding any road samples.
	const preliminary = validateTrack(track, 0)
	if (preliminary.code !== 'too-short')
		throw new Error(`${track.name}: ${preliminary.code}: ${preliminary.message}`)
	const controls = track.points.slice(0, -1)
	let estimatedSamples = 0
	for (const [index, point] of controls.entries()) {
		const next = controls[(index + 1) % controls.length]
		if (!next) continue
		estimatedSamples += Math.max(
			4,
			Math.ceil(Math.hypot(next.x - point.x, next.y - point.y) / 9),
		)
		if (estimatedSamples > 10000)
			throw new Error(
				`${track.name}: Calibration geometry-sample budget exceeded (10000)`,
			)
	}
	const { path } = buildTrackGeometry(track)
	if (path.splits && path.splits.reduce((count, arm) => count + arm.path.points.length, path.points.length) > 10000)
		throw new Error(`${track.name}: Calibration geometry-sample budget exceeded (10000)`)
	const validation = validateTrack(track, path.totalLength, path)
	if (!validation.ready) throw new Error(`${track.name}: ${validation.message}`)
	return path
}
