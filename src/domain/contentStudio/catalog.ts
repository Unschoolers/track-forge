import { decodeStudioLifecycle, type StudioLifecycle } from './catalogLifecycle.js'
import { bundledStudioCosmetics } from './bundledCosmetics.js'
import { pngDimensions, webpDimensions } from './raster.js'
import { isCarId, type CarId } from '../carId.js'
import { VEHICLE_SKINS, type BundledVehicleSkinId } from '../progression/vehicleSkins.js'

export const STUDIO_KINDS = ['vehicle-skin', 'avatar', 'racer-card', 'reaction', 'topper', 'card-background'] as const
export const STUDIO_RARITIES = ['Common', 'Rare', 'Super Rare', 'Legendary'] as const
export type StudioKind = (typeof STUDIO_KINDS)[number]
export type StudioRarity = (typeof STUDIO_RARITIES)[number]
export type StudioPoint = { readonly x: number; readonly y: number }
export type StudioLightAnchors = { readonly headlights: readonly [StudioPoint, StudioPoint]; readonly taillights: readonly [StudioPoint, StudioPoint] }
export type StudioArtwork = { readonly type: 'bundled' } | { readonly type: 'upload'; readonly paintMask?: string; readonly dataUrl: string; readonly width: number; readonly height: number }
export type StudioContent = { readonly id: string; readonly kind: StudioKind; readonly label: string; readonly rarity: StudioRarity; readonly car: CarId; readonly artwork: StudioArtwork; readonly lights?: StudioLightAnchors; readonly frames?: number; readonly columns?: number; readonly fps?: number }
export type StudioThumbnail = { readonly dataUrl: string; readonly width: number; readonly height: number }
export type StudioRecord = { readonly thumbnail?: StudioThumbnail; readonly lifecycle?: StudioLifecycle; readonly content: StudioContent; readonly revision: string; readonly state: 'draft' | 'published'; readonly updatedAt: number; readonly publishedAt?: number }

export const STUDIO_THUMBNAIL_DIMENSION = 512
export const STUDIO_THUMBNAIL_DATA_LIMIT = 128 * 1024
export const LEGACY_STUDIO_THUMBNAIL_DIMENSION = 128

const MAX_BYTES = 768 * 1024
const MAX_DIMENSION = 2048
const MAX_FRAMES = 64
const MAX_FPS = 60
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function object(value: unknown, keys: readonly string[], name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid ${name}`)
  const result = value as Record<string, unknown>
  if (Object.keys(result).some(key => !keys.includes(key))) throw new Error(`Unexpected ${name} property`)
  return result
}
function integer(value: unknown, min: number, max: number, name: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`)
  return value
}
function decodeBytes(data: string): Uint8Array {
  if (data.length > Math.ceil(MAX_BYTES / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) throw new Error('Invalid image encoding or size')
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  const bytes = new Uint8Array(data.length / 4 * 3 - padding)
  if (bytes.length > MAX_BYTES) throw new Error('Image too large')
  for (let i = 0, out = 0; i < data.length; i += 4) {
    const n = (BASE64.indexOf(data[i] ?? '') << 18) | (BASE64.indexOf(data[i + 1] ?? '') << 12) | (Math.max(0, BASE64.indexOf(data[i + 2] ?? '')) << 6) | Math.max(0, BASE64.indexOf(data[i + 3] ?? ''))
    if (out < bytes.length) bytes[out++] = n >> 16
    if (out < bytes.length) bytes[out++] = n >> 8 & 255
    if (out < bytes.length) bytes[out++] = n & 255
  }
  return bytes
}
function artwork(raw: unknown): StudioArtwork {
  const value = object(raw, ['type', 'dataUrl', 'width', 'height', 'paintMask'], 'artwork')
  if (value.type === 'bundled') {
    if (Object.keys(value).length !== 1) throw new Error('Invalid bundled artwork')
    return { type: 'bundled' }
  }
  if (value.type !== 'upload' || typeof value.dataUrl !== 'string') throw new Error('Invalid uploaded artwork')
  const prefix = value.dataUrl.startsWith('data:image/png;base64,') ? 'data:image/png;base64,' : value.dataUrl.startsWith('data:image/webp;base64,') ? 'data:image/webp;base64,' : undefined
  if (!prefix) throw new Error('Artwork must be a PNG or WebP data URL')
  const width = integer(value.width, 1, MAX_DIMENSION, 'width')
  const height = integer(value.height, 1, MAX_DIMENSION, 'height')
  const bytes = decodeBytes(value.dataUrl.slice(prefix.length))
  const [actualWidth, actualHeight] = prefix.includes('png') ? pngDimensions(bytes) : webpDimensions(bytes)
  if (width !== actualWidth || height !== actualHeight) throw new Error('Image dimensions do not match')
  const upload = { type: 'upload' as const, dataUrl: value.dataUrl, width, height }
  if (value.paintMask === undefined) return upload
  return { ...upload, paintMask: validatedPaintMask(value.paintMask, width, height, bytes.length) }
}

function validatedPaintMask(raw: unknown, width: number, height: number, size: number): string {
  const prefix = 'data:image/png;base64,'
  if (typeof raw !== 'string' || !raw.startsWith(prefix)) throw new Error('Expected a PNG paint mask')
  const bytes = decodeBytes(raw.slice(prefix.length))
  if (size + bytes.length > MAX_BYTES) throw new Error('Artwork and paint mask exceed 768 KiB. Use a smaller image.')
  const [w, h] = pngDimensions(bytes)
  if (w !== width || h !== height) throw new Error('Paint mask dimensions do not match')
  return raw
}
export function decodeStudioThumbnail(raw: unknown): StudioThumbnail {
  const value = object(raw, ['dataUrl', 'width', 'height'], 'thumbnail')
  if (typeof value.dataUrl !== 'string' || value.dataUrl.length > STUDIO_THUMBNAIL_DATA_LIMIT) throw new Error('Invalid thumbnail size')
  const image = artwork({ type: 'upload', ...value })
  if (image.type !== 'upload' || image.width > STUDIO_THUMBNAIL_DIMENSION || image.height > STUDIO_THUMBNAIL_DIMENSION) throw new Error('Invalid thumbnail dimensions')
  return { dataUrl: image.dataUrl, width: image.width, height: image.height }
}
function point(raw: unknown): StudioPoint {
  const value = object(raw, ['x', 'y'], 'point')
  if (typeof value.x !== 'number' || !Number.isFinite(value.x) || value.x < -128 || value.x > 128 || typeof value.y !== 'number' || !Number.isFinite(value.y) || value.y < -128 || value.y > 128) throw new Error('Invalid light point')
  return { x: value.x, y: value.y }
}
function pair(raw: unknown): readonly [StudioPoint, StudioPoint] {
  if (!Array.isArray(raw) || raw.length !== 2) throw new Error('Invalid light pair')
  return [point(raw[0]), point(raw[1])]
}
function lightAnchors(raw: unknown): StudioLightAnchors {
  const value = object(raw, ['headlights', 'taillights'], 'lights')
  return { headlights: pair(value.headlights), taillights: pair(value.taillights) }
}
export function bundledStudioSkins(): readonly StudioContent[] {
  return (Object.keys(VEHICLE_SKINS) as BundledVehicleSkinId[]).map(id => ({ id, kind: 'vehicle-skin', label: VEHICLE_SKINS[id].label, rarity: 'Legendary', car: VEHICLE_SKINS[id].car, artwork: { type: 'bundled' } }))
}
type StudioIdentity = Pick<StudioContent, 'id' | 'kind' | 'label' | 'rarity' | 'car'>
export type StudioSummary = StudioIdentity & Pick<StudioRecord, 'revision' | 'state' | 'updatedAt' | 'publishedAt' | 'thumbnail' | 'lifecycle'>
function identity(value: Record<string, unknown>): StudioIdentity {
  if (typeof value.kind !== 'string' || !STUDIO_KINDS.some(kind => kind === value.kind)) throw new Error('Invalid kind')
  if (typeof value.rarity !== 'string' || !STUDIO_RARITIES.some(rarity => rarity === value.rarity)) throw new Error('Invalid rarity')
  if (!isCarId(value.car)) throw new Error('Invalid car')
  if (typeof value.id !== 'string' || !/^[a-z0-9]+(?:[-:][a-z0-9]+)*$/.test(value.id) || value.id.length > 80) throw new Error('Invalid id')
  if (value.kind === 'vehicle-skin' && !value.id.startsWith(`${value.car}:`)) throw new Error('Skin id must start with its car')
  if (typeof value.label !== 'string' || !value.label.trim() || value.label.length > 80 || value.label !== value.label.trim()) throw new Error('Invalid label')
  const builtIn = [...bundledStudioSkins(), ...bundledStudioCosmetics()].find(skin => skin.id === value.id)
  if (builtIn && (value.kind !== builtIn.kind || value.car !== builtIn.car)) throw new Error('Invalid bundled identity')
  return { id: value.id, kind: value.kind as StudioKind, label: value.label, rarity: value.rarity as StudioRarity, car: value.car }
}
function metadata(value: Record<string, unknown>): Pick<StudioRecord, 'revision' | 'state' | 'updatedAt' | 'publishedAt' | 'lifecycle'> {
  if (typeof value.revision !== 'string' || !/^[a-f0-9]{64}$/.test(value.revision)) throw new Error('Invalid revision')
  if (value.state !== 'draft' && value.state !== 'published') throw new Error('Invalid state')
  const updatedAt = integer(value.updatedAt, 0, Number.MAX_SAFE_INTEGER, 'updatedAt')
  const publishedAt = value.publishedAt === undefined ? undefined : integer(value.publishedAt, 0, Number.MAX_SAFE_INTEGER, 'publishedAt')
  if (value.state === 'published' && publishedAt === undefined) throw new Error('Published record requires publishedAt')
  const lifecycle = decodeStudioLifecycle(value.lifecycle)
  return { revision: value.revision, state: value.state, updatedAt, ...(publishedAt === undefined ? {} : { publishedAt }), ...(lifecycle ? { lifecycle } : {}) }
}
function validateContentFields(base: StudioIdentity, image: StudioArtwork, value: Record<string, unknown>): void {
  const builtIn = [...bundledStudioSkins(), ...bundledStudioCosmetics()].some(skin => skin.id === base.id)
  if (builtIn !== (image.type === 'bundled')) throw new Error('Invalid bundled artwork')
  if (base.kind !== 'vehicle-skin' && value.lights !== undefined) throw new Error('Lights require a vehicle skin')
  if (base.kind !== 'reaction' && (value.frames !== undefined || value.columns !== undefined || value.fps !== undefined)) throw new Error('Animation requires a reaction')
  const frames = value.frames === undefined ? 1 : integer(value.frames, 1, MAX_FRAMES, 'frames')
  const columns = value.columns === undefined ? frames : integer(value.columns, 1, frames, 'columns')
  const rows = Math.ceil(frames / columns)
  if (image.type === 'upload' && (image.width % columns !== 0 || image.height % rows !== 0)) throw new Error('Reaction grid must divide image dimensions')
}
export function decodeStudioContent(raw: unknown): StudioContent {
  const value = object(raw, ['id', 'kind', 'label', 'rarity', 'car', 'artwork', 'lights', 'frames', 'columns', 'fps'], 'content')
  const base = identity(value)
  const image = artwork(value.artwork)
  if (image.type === 'upload' && image.paintMask && base.kind !== 'vehicle-skin') throw new Error('Only vehicles support paint masks')
  validateContentFields(base, image, value)
  return { ...base, artwork: image,
    ...(value.lights === undefined ? {} : { lights: lightAnchors(value.lights) }),
    ...(value.frames === undefined ? {} : { frames: integer(value.frames, 1, MAX_FRAMES, 'frames') }),
    ...(value.columns === undefined ? {} : { columns: integer(value.columns, 1, MAX_FRAMES, 'columns') }),
    ...(value.fps === undefined ? {} : { fps: integer(value.fps, 1, MAX_FPS, 'fps') }) }
}
export function decodeStudioSummary(raw: unknown): StudioSummary {
  const value = object(raw, ['id', 'kind', 'label', 'rarity', 'car', 'revision', 'state', 'updatedAt', 'publishedAt', 'thumbnail', 'lifecycle'], 'summary')
  return { ...identity(value), ...metadata(value), ...(value.thumbnail === undefined ? {} : { thumbnail: decodeStudioThumbnail(value.thumbnail) }) }
}
export function decodeStudioRecord(raw: unknown): StudioRecord {
  const value = object(raw, ['content', 'revision', 'state', 'updatedAt', 'publishedAt', 'thumbnail', 'lifecycle'], 'record')
  return { content: decodeStudioContent(value.content), ...metadata(value), ...(value.thumbnail === undefined ? {} : { thumbnail: decodeStudioThumbnail(value.thumbnail) }) }
}
