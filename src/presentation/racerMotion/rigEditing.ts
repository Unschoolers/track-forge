import { height, width } from './mesh.js'
import { type RacerRig, racerRigs } from './rig.js'

export interface RigProfile {
  readonly rig: RacerRig
  readonly intensity: number
}

const bodyLandmarks = ['hip', 'neck', 'head', 'hair', 'reach', 'prop'] as const
type BodyLandmark = typeof bodyLandmarks[number]
export type RigLandmark = BodyLandmark | 'eye0' | 'eye1'
type Point = RacerRig['head']
type Eye = RacerRig['eyes'][number]

const gap = 12
const minEyeRadius = 3
const maxEyeRadius = 14
const maxEyeSlope = 0.9
const maxGesture = 16
const maxLift = 14
const eyeOffset = 12
const defaultEyeRadius = 8
const storagePrefix = 'wheeligans:racer-rig:v1:'
const profileVersion = 1

const genericRig: RacerRig = {
  hip: [210, 330], neck: [210, 144], head: [210, 76],
  hair: [165, 75], reach: [100, 225], prop: [320, 230],
  eyes: [[194, 84, 8, 0], [226, 84, 8, 0]],
  direction: 1, gesture: [-8, -6], lift: 6,
}

const defaults = new Map<string, RacerRig>(Object.entries(racerRigs))

export function defaultRigProfile(assetKey: string): RigProfile {
  return { rig: defaults.get(assetKey) ?? genericRig, intensity: 1 }
}

export function rigLandmarks(profile: RigProfile): readonly { id: RigLandmark; x: number; y: number }[] {
  const { rig } = profile
  const points = bodyLandmarks.map(id => ({ id, x: rig[id][0], y: rig[id][1] }))
  const eyes = rig.eyes.map(([x, y], index) => ({ id: index === 0 ? 'eye0' as const : 'eye1' as const, x, y }))
  return [...points, ...eyes]
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

function boundedPoint(x: number, y: number): Point {
  return [clamp(x, 0, width), clamp(y, 0, height)]
}

function boundBodyPoint(rig: RacerRig, id: BodyLandmark, point: Point): Point {
  const [x, y] = point
  switch (id) {
    case 'head': return [x, Math.min(y, rig.neck[1] - gap)]
    case 'neck': return [x, clamp(y, rig.head[1] + gap, rig.hip[1] - gap)]
    case 'hip': return [x, Math.max(y, rig.neck[1] + gap)]
    default: return point
  }
}

function replaceEye(profile: RigProfile, index: 0 | 1, update: (eye: Eye) => Eye): RigProfile {
  const eyes = profile.rig.eyes.map((eye, i) => i === index ? update(eye) : eye)
  return { ...profile, rig: { ...profile.rig, eyes } }
}

export function moveRigLandmark(profile: RigProfile, id: RigLandmark, x: number, y: number): RigProfile {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return profile
  const point = boundedPoint(x, y)
  if (id === 'eye0' || id === 'eye1') {
    return replaceEye(profile, id === 'eye0' ? 0 : 1, ([, , radius, slope]) => [...point, radius, slope])
  }
  return { ...profile, rig: { ...profile.rig, [id]: boundBodyPoint(profile.rig, id, point) } }
}

export function setRigIntensity(profile: RigProfile, intensity: number): RigProfile {
  return Number.isFinite(intensity) ? { ...profile, intensity: clamp(intensity, 0, 1) } : profile
}

export function setRigEyeCount(profile: RigProfile, count: 0 | 1 | 2): RigProfile {
  const eyes = [...profile.rig.eyes].slice(0, count)
  const [x, y] = profile.rig.head
  while (eyes.length < count) {
    const point = boundedPoint(x + (eyes.length === 0 ? -eyeOffset : eyeOffset), y + defaultEyeRadius)
    eyes.push([...point, defaultEyeRadius, 0])
  }
  return { ...profile, rig: { ...profile.rig, eyes } }
}

export function setRigEye(profile: RigProfile, index: 0 | 1, radius: number, slope: number): RigProfile {
  if (!Number.isFinite(radius) || !Number.isFinite(slope)) return profile
  return replaceEye(profile, index, ([x, y]) => [x, y, clamp(radius, minEyeRadius, maxEyeRadius), clamp(slope, -maxEyeSlope, maxEyeSlope)])
}

export function setRigGesture(profile: RigProfile, x: number, y: number): RigProfile {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return profile
  return { ...profile, rig: { ...profile.rig, gesture: [clamp(x, -maxGesture, maxGesture), clamp(y, -maxGesture, maxGesture)] } }
}

export function setRigLift(profile: RigProfile, lift: number): RigProfile {
  if (!Number.isFinite(lift)) return profile
  return { ...profile, rig: { ...profile.rig, lift: clamp(lift, 0, maxLift) } }
}

export function setRigDirection(profile: RigProfile, direction: RacerRig['direction']): RigProfile {
  return { ...profile, rig: { ...profile.rig, direction } }
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function record(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  return Object.fromEntries(Object.entries(raw))
}

function readPair(raw: unknown, maxX: number, maxY: number, min = 0): Point | undefined {
  if (!Array.isArray(raw) || raw.length !== 2) return undefined
  const [x, y] = raw
  return inRange(x, min, maxX) && inRange(y, min, maxY) ? [x, y] : undefined
}

function readEye(raw: unknown): Eye | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined
  const [x, y, radius, slope] = raw
  if (!inRange(x, 0, width) || !inRange(y, 0, height)) return undefined
  if (!inRange(radius, minEyeRadius, maxEyeRadius) || !inRange(slope, -maxEyeSlope, maxEyeSlope)) return undefined
  return [x, y, radius, slope]
}

function readEyes(raw: unknown): Eye[] | undefined {
  if (!Array.isArray(raw) || raw.length > 2) return undefined
  const eyes: Eye[] = []
  for (const value of raw) {
    const eye = readEye(value)
    if (!eye) return undefined
    eyes.push(eye)
  }
  return eyes
}

function readBody(value: Record<string, unknown>) {
  const hip = readPair(value.hip, width, height)
  const neck = readPair(value.neck, width, height)
  const head = readPair(value.head, width, height)
  if (!hip || !neck || !head || head[1] + gap > neck[1] || neck[1] + gap > hip[1]) return undefined
  const hair = readPair(value.hair, width, height)
  const reach = readPair(value.reach, width, height)
  const prop = readPair(value.prop, width, height)
  return hair && reach && prop ? { hip, neck, head, hair, reach, prop } : undefined
}

function readRig(raw: unknown): RacerRig | undefined {
  const value = record(raw)
  if (!value) return undefined
  const body = readBody(value)
  const eyes = readEyes(value.eyes)
  const gesture = readPair(value.gesture, maxGesture, maxGesture, -maxGesture)
  const { lift, direction } = value
  if (!body || !eyes || !gesture || !inRange(lift, 0, maxLift)) return undefined
  if (direction !== 1 && direction !== -1) return undefined
  return { ...body, eyes, gesture, lift, direction }
}

export function encodeRigProfile(profile: RigProfile): string {
  return JSON.stringify({ version: profileVersion, ...profile })
}

export function decodeRigProfile(json: string): RigProfile | undefined {
  let raw: unknown
  try { raw = JSON.parse(json) }
  catch { return undefined }
  const value = record(raw)
  if (value?.version !== profileVersion || !inRange(value.intensity, 0, 1)) return undefined
  const rig = readRig(value.rig)
  return rig ? { rig, intensity: value.intensity } : undefined
}

export function loadRigProfile(storage: Pick<Storage, 'getItem'>, key: string): RigProfile {
  const raw = storage.getItem(`${storagePrefix}${key}`)
  if (raw === null) return defaultRigProfile(key)
  const profile = decodeRigProfile(raw)
  if (!profile) throw new Error('Saved rig profile is invalid. Reset the rig to restore its defaults.')
  return profile
}

export function saveRigProfile(storage: Pick<Storage, 'setItem'>, key: string, profile: RigProfile): void {
  const json = encodeRigProfile(profile)
  if (!decodeRigProfile(json)) throw new Error('Cannot save an invalid rig profile.')
  storage.setItem(`${storagePrefix}${key}`, json)
}
