const MINIMUM_APPROACH_ZOOM = .5
const RING_GROWTH = .5

/** Share the initial world-to-screen scale between the marker and race camera. */
export function driveStartZoom(editorZoom: number): number {
  return Math.max(editorZoom, MINIMUM_APPROACH_ZOOM)
}

export function driveMarkerScale(editorZoom: number) {
  const zoom = driveStartZoom(editorZoom)
  // Keep the heading arrow visible around a fingertip at every zoom level.
  const ring = 1 + Math.max(0, zoom - 1) * RING_GROWTH
  return { ring, car: zoom / ring }
}
