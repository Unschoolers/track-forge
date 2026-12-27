import { pngDimensions, webpDimensions } from '../../domain/contentStudio/raster.js'
import { readStoredZip } from '../../infrastructure/export/readStoredZip.js'
import { createStoredZip, type ZipEntry } from '../../infrastructure/export/storedZip.js'
import { chestSide, MAX_CHEST_MOTION, type LayeredRigChestMotion } from './layeredRigChest.js'

export interface LayeredRigPoint { readonly x: number; readonly y: number }
export interface LayeredRigJoint extends LayeredRigPoint {
  readonly id: string
  readonly motion?: LayeredRigChestMotion
}

type Pair = readonly [number, number]
type Triangle = readonly [number, number, number]

export interface LayeredRigLayer {
  readonly id: string
  readonly image: string
  readonly parent: string | null
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly pivot: LayeredRigPoint
  readonly joints: readonly LayeredRigJoint[]
  readonly mesh: {
    readonly vertices: readonly Pair[]
    readonly triangles: readonly Triangle[]
    readonly positions?: readonly Pair[]
  }
  readonly animation: { readonly idleDegrees: number; readonly tapDegrees: number }
}

export interface LayeredRigManifest {
  readonly format: 'wheeligans-wheelrig'
  readonly version: 1
  readonly source: {
    readonly key: string
    readonly sha256: string
    readonly image: 'original.webp' | 'original.png'
    readonly width: number
    readonly height: number
  }
  /** Draw in array order; a parent must precede its children. */
  readonly layers: readonly LayeredRigLayer[]
}

export interface LayeredRigPackage {
  readonly manifest: LayeredRigManifest
  /** Only image files, including the unchanged source artwork. */
  readonly files: readonly ZipEntry[]
}

export const MAX_LAYERED_RIG_BYTES = 33_554_432
export const MAX_LAYERED_RIG_IDLE_DEGREES = 15
export const MAX_LAYERED_RIG_TAP_DEGREES = 30
export const MAX_LAYERED_RIG_VERTEX_OFFSET = .25
const MAX_RIG_JSON_BYTES = 2_097_152
const MAX_DIMENSION = 2048
const MAX_IMAGE_PIXELS = 16_777_216 // Includes the source image and all independent layer textures.
const MAX_LAYERS = 12
const MIN_LAYERS = 2
const MAX_JOINTS = 32
const MAX_VERTICES = 1024
const MAX_TRIANGLES = 4096
const MAX_SOURCE_KEY = 240
const MAX_ID_LENGTH = 40
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const SHA256_PATTERN = /^[a-f0-9]{64}$/
const UPLOADED_SOURCE = /^upload:[a-z0-9]+(?:[-:][a-z0-9]+)*@[a-f0-9]{64}$/
const BUNDLED_SOURCE = /^src\/assets\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:webp|png)$/
const LAYER_IMAGE = /^layers\/[a-zA-Z0-9][a-zA-Z0-9_-]*\.png$/
const POSITION_SCALE = 2
const SHA_RADIX = 16
const SHA_HEX_DIGITS = 2
const PAIR_LENGTH = 2
const TRIANGLE_LENGTH = 3

function invalid(field: string): never { throw new Error(`Invalid layered rig ${field}.`) }

function object(raw: unknown, keys: readonly string[], field: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid(field)
  for (const key of Object.keys(raw)) if (!keys.includes(key)) invalid(field)
  return Object.fromEntries(Object.entries(raw))
}

function number(raw: unknown, min: number, max: number, field: string): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) invalid(field)
  return raw
}

function integer(raw: unknown, min: number, max: number, field: string): number {
  const value = number(raw, min, max, field)
  if (!Number.isInteger(value)) invalid(field)
  return value
}

function string(raw: unknown, pattern: RegExp, max: number, field: string): string {
  if (typeof raw !== 'string' || raw.length > max || !pattern.test(raw)) invalid(field)
  return raw
}

function list(raw: unknown, min: number, max: number, field: string): readonly unknown[] {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max) invalid(field)
  return raw
}

function dimensions(raw: Record<string, unknown>) {
  return { width: integer(raw.width, 1, MAX_DIMENSION, 'image width'), height: integer(raw.height, 1, MAX_DIMENSION, 'image height') }
}

export function validLayeredRigSourceKey(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_SOURCE_KEY && (BUNDLED_SOURCE.test(value) || UPLOADED_SOURCE.test(value))
}

function source(raw: unknown): LayeredRigManifest['source'] {
  const value = object(raw, ['key', 'sha256', 'image', 'width', 'height'], 'source')
  if (!validLayeredRigSourceKey(value.key)) invalid('source key')
  if (value.image !== 'original.webp' && value.image !== 'original.png') invalid('source image')
  return { key: value.key, sha256: string(value.sha256, SHA256_PATTERN, SHA_HEX_DIGITS * 32, 'source checksum'), image: value.image, ...dimensions(value) }
}

function coordinates(raw: Record<string, unknown>, size: Pick<LayeredRigManifest['source'], 'width' | 'height'>): LayeredRigPoint {
  return {
    x: number(raw.x, -size.width, size.width * POSITION_SCALE, 'x coordinate'),
    y: number(raw.y, -size.height, size.height * POSITION_SCALE, 'y coordinate'),
  }
}

function jointMotion(raw: unknown, id: string): LayeredRigChestMotion | undefined {
  if (raw === undefined) return undefined
  if (!chestSide(id)) invalid('chest motion joint')
  const value = object(raw, ['idle', 'tap'], 'chest motion')
  return {
    idle: number(value.idle, 0, MAX_CHEST_MOTION, 'chest idle motion'),
    tap: number(value.tap, 0, MAX_CHEST_MOTION, 'chest tap motion'),
  }
}

function joints(raw: unknown, size: LayeredRigManifest['source']): readonly LayeredRigJoint[] {
  const ids = new Set<string>()
  return list(raw, 0, MAX_JOINTS, 'joints').map(item => {
    const value = object(item, ['id', 'x', 'y', 'motion'], 'joint')
    const id = string(value.id, ID_PATTERN, MAX_ID_LENGTH, 'joint ID')
    if (ids.has(id)) invalid('duplicate joint ID')
    ids.add(id)
    const motion = jointMotion(value.motion, id)
    return { id, ...coordinates(value, size), ...(motion ? { motion } : {}) }
  })
}

function pair(raw: unknown, margin: number, field: string): Pair {
  const values = list(raw, PAIR_LENGTH, PAIR_LENGTH, field)
  return [number(values[0], -margin, 1 + margin, field), number(values[1], -margin, 1 + margin, field)]
}

function triangle(raw: unknown, vertices: number): Triangle {
  const values = list(raw, TRIANGLE_LENGTH, TRIANGLE_LENGTH, 'triangle')
  const a = integer(values[0], 0, vertices - 1, 'triangle index')
  const b = integer(values[1], 0, vertices - 1, 'triangle index')
  const c = integer(values[2], 0, vertices - 1, 'triangle index')
  if (a === b || b === c || a === c) invalid('duplicate triangle index')
  return [a, b, c]
}

function winding(points: readonly Pair[], [i, j, k]: Triangle): number {
  const a = points[i], b = points[j], c = points[k]
  if (!a || !b || !c) invalid('triangle vertex')
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

function sameWinding(original: number, edited: number): boolean {
  return Math.abs(edited) > Number.EPSILON && Math.sign(original) === Math.sign(edited)
}

/** Fast validation for vertex drags on an already validated layer mesh. */
export function validLayerMeshPositions(mesh: LayeredRigLayer['mesh']): boolean {
  const { vertices, triangles, positions } = mesh
  if (!positions) return true
  if (positions.length !== vertices.length) return false
  const margin = MAX_LAYERED_RIG_VERTEX_OFFSET
  if (!positions.every(point => point.every(v => Number.isFinite(v) && v >= -margin && v <= 1 + margin))) return false
  return triangles.every(item => sameWinding(winding(vertices, item), winding(positions, item)))
}

function validateTriangles(triangles: readonly Triangle[], uv: readonly Pair[], positions?: readonly Pair[]) {
  const seen = new Set<string>()
  for (const item of triangles) {
    const id = [...item].sort((a, b) => a - b).join(',')
    if (seen.has(id)) invalid('duplicate triangle')
    seen.add(id)
    const area = winding(uv, item)
    if (Math.abs(area) <= Number.EPSILON) invalid('degenerate triangle')
    if (positions && !sameWinding(area, winding(positions, item))) invalid('folded or degenerate mesh')
  }
}

function mesh(raw: unknown): LayeredRigLayer['mesh'] {
  const value = object(raw, ['vertices', 'triangles', 'positions'], 'mesh')
  const vertices = list(value.vertices, TRIANGLE_LENGTH, MAX_VERTICES, 'vertices').map(item => pair(item, 0, 'UV'))
  const triangles = list(value.triangles, 1, MAX_TRIANGLES, 'triangles').map(item => triangle(item, vertices.length))
  const positions = value.positions === undefined ? undefined
    : list(value.positions, vertices.length, vertices.length, 'positions').map(item => pair(item, MAX_LAYERED_RIG_VERTEX_OFFSET, 'position'))
  validateTriangles(triangles, vertices, positions)
  return { vertices, triangles, ...(positions ? { positions } : {}) }
}

function animation(raw: unknown): LayeredRigLayer['animation'] {
  const value = object(raw, ['idleDegrees', 'tapDegrees'], 'animation')
  return {
    idleDegrees: number(value.idleDegrees, 0, MAX_LAYERED_RIG_IDLE_DEGREES, 'idle degrees'),
    tapDegrees: number(value.tapDegrees, 0, MAX_LAYERED_RIG_TAP_DEGREES, 'tap degrees'),
  }
}

function layer(raw: unknown, size: LayeredRigManifest['source']): LayeredRigLayer {
  const value = object(raw, ['id', 'image', 'parent', 'x', 'y', 'width', 'height', 'pivot', 'joints', 'mesh', 'animation'], 'layer')
  const id = string(value.id, ID_PATTERN, MAX_ID_LENGTH, 'layer ID')
  const parent = value.parent === null ? null : string(value.parent, ID_PATTERN, MAX_ID_LENGTH, 'parent ID')
  const image = string(value.image, LAYER_IMAGE, MAX_SOURCE_KEY, 'layer image')
  return {
    id, image, parent, ...coordinates(value, size), ...dimensions(value),
    pivot: coordinates(object(value.pivot, ['x', 'y'], 'pivot'), size),
    joints: joints(value.joints, size), mesh: mesh(value.mesh), animation: animation(value.animation),
  }
}

function validateLayers(layers: readonly LayeredRigLayer[], size: LayeredRigManifest['source']) {
  const ids = new Set<string>()
  const images = new Set<string>()
  let pixels = size.width * size.height
  for (const item of layers) {
    if (ids.has(item.id) || images.has(item.image)) invalid('duplicate layer or image')
    if (item.parent !== null && !ids.has(item.parent)) invalid('parent order')
    ids.add(item.id)
    images.add(item.image)
    pixels += item.width * item.height
    if (pixels > MAX_IMAGE_PIXELS) invalid('image pixel budget')
  }
}

export function validateLayeredRigManifest(raw: unknown): LayeredRigManifest {
  const value = object(raw, ['format', 'version', 'source', 'layers'], 'manifest')
  if (value.format !== 'wheeligans-wheelrig' || value.version !== 1) invalid('format or version')
  const original = source(value.source)
  const layers = list(value.layers, MIN_LAYERS, MAX_LAYERS, 'layer count').map(item => layer(item, original))
  validateLayers(layers, original)
  return { format: 'wheeligans-wheelrig', version: 1, source: original, layers }
}

function verifyImage(file: ZipEntry, expected: Pick<LayeredRigLayer, 'width' | 'height'>) {
  const [width, height] = file.name.endsWith('.png') ? pngDimensions(file.bytes) : webpDimensions(file.bytes)
  if (width !== expected.width || height !== expected.height) invalid('image dimensions')
}

function verifyFiles(files: readonly ZipEntry[], manifest: LayeredRigManifest): Uint8Array {
  const expected = new Map<string, Pick<LayeredRigLayer, 'width' | 'height'>>()
  expected.set(manifest.source.image, manifest.source)
  for (const item of manifest.layers) expected.set(item.image, item)
  let original: Uint8Array | undefined
  for (const file of files) {
    const image = expected.get(file.name)
    if (!image) invalid('unexpected or duplicate image')
    verifyImage(file, image)
    expected.delete(file.name)
    if (file.name === manifest.source.image) original = file.bytes
  }
  if (expected.size || !original) invalid('missing image')
  return original
}

async function digest(bytes: Uint8Array): Promise<string> {
  const buffer = new Uint8Array(bytes).buffer
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))
  return Array.from(hash, byte => byte.toString(SHA_RADIX).padStart(SHA_HEX_DIGITS, '0')).join('')
}

export async function decodeWheelRig(bytes: Uint8Array): Promise<LayeredRigPackage> {
  const entries = readStoredZip(bytes, MAX_LAYERED_RIG_BYTES)
  const metadata = entries.find(item => item.name === 'rig.json')
  if (!metadata || metadata.bytes.length > MAX_RIG_JSON_BYTES) invalid('manifest file')
  const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(metadata.bytes))
  const manifest = validateLayeredRigManifest(raw)
  const files = entries.filter(item => item !== metadata)
  const original = verifyFiles(files, manifest)
  if (await digest(original) !== manifest.source.sha256) invalid('source checksum')
  return { manifest, files }
}

/** Repackage edited rig geometry, retaining the exact imported image bytes. */
export function encodeWheelRig(pkg: LayeredRigPackage, manifest = pkg.manifest): Uint8Array<ArrayBuffer> {
  const valid = validateLayeredRigManifest(manifest)
  const original = pkg.manifest.source
  if (valid.source.key !== original.key || valid.source.sha256 !== original.sha256 || valid.source.image !== original.image ||
    valid.source.width !== original.width || valid.source.height !== original.height) invalid('modified source identity')
  verifyFiles(pkg.files, valid)
  const metadata = new TextEncoder().encode(JSON.stringify(valid))
  if (metadata.length > MAX_RIG_JSON_BYTES) invalid('manifest file')
  const output = createStoredZip([{ name: 'rig.json', bytes: metadata }, ...pkg.files])
  if (output.length > MAX_LAYERED_RIG_BYTES) invalid('package size')
  return output
}
