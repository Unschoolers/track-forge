import { type LayeredRigLayer, type LayeredRigManifest, type LayeredRigPoint, validLayerMeshPositions, MAX_LAYERED_RIG_IDLE_DEGREES, MAX_LAYERED_RIG_TAP_DEGREES, MAX_LAYERED_RIG_VERTEX_OFFSET } from './layeredRigFormat.js'
import { chestMotion, MAX_CHEST_MOTION, type LayeredRigChestMotion } from './layeredRigChest.js'

export { chestMotion, MAX_CHEST_MOTION }

export type LayerEditMode = 'placement' | 'joints' | 'mesh'
export interface LayerEditSelection { readonly layerId: string; readonly mode: LayerEditMode; readonly pointId: string }
export interface LayerEditPoint extends LayeredRigPoint { readonly id: string; readonly label: string }

const PIVOT = 'pivot'
const PLACEMENT = 'placement'
const VERTEX = 'vertex:'
const JOINT = 'joint:'
const MESH_MIN = -MAX_LAYERED_RIG_VERTEX_OFFSET
const MESH_MAX = 1 + MAX_LAYERED_RIG_VERTEX_OFFSET
const OUTSIDE = 2
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const point = (value: LayeredRigPoint, maxX: number, maxY: number) => ({
  x: Math.round(clamp(value.x, -maxX, maxX * OUTSIDE)), y: Math.round(clamp(value.y, -maxY, maxY * OUTSIDE)),
})

export function findRigLayer(manifest: LayeredRigManifest, id: string): LayeredRigLayer {
  const layer = manifest.layers.find(item => item.id === id)
  if (!layer) throw new Error('Selected mesh is unavailable.')
  return layer
}
const jointNames: Readonly<Record<string, string>> = {
  HP: 'Hip', HD: 'Head', HR: 'Hair', NK: 'Neck', LE: 'Left eye', RE: 'Right eye',
  LB: 'Left chest', RB: 'Right chest', leftChest: 'Left chest', rightChest: 'Right chest',
  RA: 'Reaching arm', OA: 'Other arm / prop', LK: 'Left knee', RK: 'Right knee',
}
export function layerLabel(id: string): string {
  return jointNames[id] ?? id.replaceAll('-', ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, letter => letter.toUpperCase())
}
export function layerEditPoints(layer: LayeredRigLayer, mode: LayerEditMode): readonly LayerEditPoint[] {
  if (mode === 'placement') return [{ id: PLACEMENT, label: 'Layer origin', x: layer.x, y: layer.y }]
  if (mode === 'joints') return [
    { id: PIVOT, label: 'Pivot', ...layer.pivot },
    ...layer.joints.map(joint => ({ ...joint, id: JOINT + joint.id, label: layerLabel(joint.id) })),
  ]
  return (layer.mesh.positions ?? layer.mesh.vertices).map(([x, y], index) => ({
    id: VERTEX + index, label: `Vertex ${index + 1}`, x: layer.x + x * layer.width, y: layer.y + y * layer.height,
  }))
}
export function editPoint(manifest: LayeredRigManifest, selection: LayerEditSelection): LayerEditPoint {
  const points = layerEditPoints(findRigLayer(manifest, selection.layerId), selection.mode)
  const selected = points.find(item => item.id === selection.pointId) ?? points[0]
  if (!selected) throw new Error('Mesh has no editable points.')
  return selected
}
function replaceLayer(manifest: LayeredRigManifest, replacement: LayeredRigLayer): LayeredRigManifest {
  if (manifest.layers.includes(replacement)) return manifest
  return { ...manifest, layers: manifest.layers.map(layer => layer.id === replacement.id ? replacement : layer) }
}
function allowedDelta(values: readonly number[], target: number, size: number): number {
  return clamp(target, -size - Math.min(...values), size * OUTSIDE - Math.max(...values))
}
function movePlacement(layer: LayeredRigLayer, next: LayeredRigPoint, size: LayeredRigPoint): LayeredRigLayer {
  const anchors = [layer, layer.pivot, ...layer.joints]
  const dx = allowedDelta(anchors.map(anchor => anchor.x), next.x - layer.x, size.x)
  const dy = allowedDelta(anchors.map(anchor => anchor.y), next.y - layer.y, size.y)
  const shift = (anchor: LayeredRigPoint) => ({ x: anchor.x + dx, y: anchor.y + dy })
  return { ...layer, ...shift(layer), pivot: shift(layer.pivot), joints: layer.joints.map(joint => ({ ...joint, ...shift(joint) })) }
}
function moveJoint(layer: LayeredRigLayer, id: string, next: LayeredRigPoint): LayeredRigLayer {
  if (id === PIVOT) return { ...layer, pivot: next }
  return { ...layer, joints: layer.joints.map(joint => JOINT + joint.id === id ? { ...joint, ...next } : joint) }
}
function moveVertex(layer: LayeredRigLayer, id: string, next: LayeredRigPoint): LayeredRigLayer {
  if (!id.startsWith(VERTEX)) return layer
  const index = Number(id.slice(VERTEX.length))
  const coordinates: readonly [number, number] = [
    clamp((next.x - layer.x) / layer.width, MESH_MIN, MESH_MAX),
    clamp((next.y - layer.y) / layer.height, MESH_MIN, MESH_MAX),
  ]
  const positions = (layer.mesh.positions ?? layer.mesh.vertices).map((vertex, i) => i === index ? coordinates : vertex)
  const mesh = { ...layer.mesh, positions }
  return validLayerMeshPositions(mesh) ? { ...layer, mesh } : layer
}
export function moveLayerEditPoint(manifest: LayeredRigManifest, selection: LayerEditSelection, next: LayeredRigPoint): LayeredRigManifest {
  if (!Number.isFinite(next.x) || !Number.isFinite(next.y)) return manifest
  const layer = findRigLayer(manifest, selection.layerId)
  if (selection.mode === 'mesh') return replaceLayer(manifest, moveVertex(layer, selection.pointId, next))
  const { width, height } = manifest.source
  const target = point(next, width, height)
  const moved = selection.mode === 'placement'
    ? movePlacement(layer, target, { x: width, y: height })
    : moveJoint(layer, selection.pointId, target)
  return replaceLayer(manifest, moved)
}
export function setLayerAnimation(manifest: LayeredRigManifest, id: string, key: 'idleDegrees' | 'tapDegrees', value: number): LayeredRigManifest {
  if (!Number.isFinite(value)) return manifest
  const layer = findRigLayer(manifest, id)
  return replaceLayer(manifest, { ...layer, animation: { ...layer.animation, [key]: clamp(value, 0, key === 'idleDegrees' ? MAX_LAYERED_RIG_IDLE_DEGREES : MAX_LAYERED_RIG_TAP_DEGREES) } })
}
export function setChestMotion(
  manifest: LayeredRigManifest, layerId: string, jointId: string, key: keyof LayeredRigChestMotion, value: number,
): LayeredRigManifest {
  if (!Number.isFinite(value)) return manifest
  const layer = findRigLayer(manifest, layerId)
  const id = jointId.startsWith(JOINT) ? jointId.slice(JOINT.length) : jointId
  const joint = layer.joints.find(item => item.id === id)
  if (!joint) return manifest
  const motion = chestMotion(joint)
  const next = clamp(value, 0, MAX_CHEST_MOTION)
  if (!motion || motion[key] === next) return manifest
  const replacement = { ...joint, motion: { ...motion, [key]: next } }
  return replaceLayer(manifest, { ...layer, joints: layer.joints.map(item => item === joint ? replacement : item) })
}
export const resetRigLayer = (manifest: LayeredRigManifest, initial: LayeredRigManifest, id: string) =>
  replaceLayer(manifest, findRigLayer(initial, id))
