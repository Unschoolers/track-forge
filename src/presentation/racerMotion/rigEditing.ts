import { height, width } from './mesh.js'
import { type ChestJoint, type RacerRig, racerRigs } from './rig.js'

export interface RigProfile {
  readonly rig: RacerRig
  readonly intensity: number
}

const bodyLandmarks = ['hip', 'neck', 'head', 'hair', 'reach', 'prop'] as const
type BodyLandmark = typeof bodyLandmarks[number]
export type RigLandmark = BodyLandmark | 'eye0' | 'eye1' | 'chest0' | 'chest1'
type Point = RacerRig['head']
type Eye = RacerRig['eyes'][number]

const gap = 12
const minEyeRadius = 3
const maxEyeRadius = 14
const maxEyeSlope = 0.9
export const minChestRadius = 15
export const maxChestRadius = 50
export const defaultChestStrength = 0.45
const chestOffsetFraction = 0.16
const chestDepthFraction = 0.33
const chestRadiusFraction = 0.15
const minChestOffset = 18
const maxChestOffset = 36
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
  const rig = defaults.get(assetKey) ?? genericRig
  return { rig: { ...rig, chest: rig.chest ?? defaultChest(rig) }, intensity: 1 }
}

export function rigLandmarks(profile: RigProfile): readonly { id: RigLandmark; x: number; y: number }[] {
  const { rig } = profile
  const points = bodyLandmarks.map(id => ({ id, x: rig[id][0], y: rig[id][1] }))
  const eyes = rig.eyes.map(([x, y], index) => ({ id: index === 0 ? 'eye0' as const : 'eye1' as const, x, y }))
  const chest = (rig.chest ?? []).map(([x, y], index) => ({ id: index === 0 ? 'chest0' as const : 'chest1' as const, x, y }))
  return [...points, ...eyes, ...chest]
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

function boundedPoint(x: number, y: number): Point {
  return [clamp(x, 0, width), clamp(y, 0, height)]
}

function defaultChest(rig: Pick<RacerRig, 'hip' | 'neck'>): readonly [ChestJoint, ChestJoint] {
  const torsoHeight = rig.hip[1] - rig.neck[1]
  const x = rig.neck[0] + (rig.hip[0] - rig.neck[0]) * chestDepthFraction
  const y = rig.neck[1] + torsoHeight * chestDepthFraction
  const offset = clamp(torsoHeight * chestOffsetFraction, minChestOffset, maxChestOffset)
  const radius = clamp(torsoHeight * chestRadiusFraction, minChestRadius, maxChestRadius)
  return [
    [...boundedPoint(x - offset, y), radius, defaultChestStrength],
    [...boundedPoint(x + offset, y), radius, defaultChestStrength],
  ]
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

function replaceChest(profile: RigProfile, index: 0 | 1, update: (joint: ChestJoint) => ChestJoint): RigProfile {
  const chest = (profile.rig.chest ?? []).map((joint, i) => i === index ? update(joint) : joint)
  return { ...profile, rig: { ...profile.rig, chest } }
}

export function moveRigLandmark(profile: RigProfile, id: RigLandmark, x: number, y: number): RigProfile {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return profile
  const point = boundedPoint(x, y)
  if (id === 'eye0' || id === 'eye1') {
    return replaceEye(profile, id === 'eye0' ? 0 : 1, ([, , radius, slope]) => [...point, radius, slope])
  }
  if (id === 'chest0' || id === 'chest1') {
    return replaceChest(profile, id === 'chest0' ? 0 : 1, ([, , radius, strength]) => [...point, radius, strength])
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

export function setRigChestCount(profile: RigProfile, count: 0 | 1 | 2): RigProfile {
  const current = profile.rig.chest ?? []
  const chest = defaultChest(profile.rig).slice(0, count).map((joint, i) => current[i] ?? joint)
  return { ...profile, rig: { ...profile.rig, chest } }
}

export function setRigChest(profile: RigProfile, index: 0 | 1, radius: number, strength: number): RigProfile {
  if (!Number.isFinite(radius) || !Number.isFinite(strength)) return profile
  return replaceChest(profile, index, ([x, y]) => [x, y, clamp(radius, minChestRadius, maxChestRadius), clamp(strength, 0, 1)])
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

function readChestJoint(raw: unknown): ChestJoint | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined
  const [x, y, radius, strength] = raw
  if (!inRange(x, 0, width) || !inRange(y, 0, height)) return undefined
  if (!inRange(radius, minChestRadius, maxChestRadius) || !inRange(strength, 0, 1)) return undefined
  return [x, y, radius, strength]
}

function readChest(raw: unknown): ChestJoint[] | undefined {
  if (!Array.isArray(raw) || raw.length > 2) return undefined
  const chest: ChestJoint[] = []
  for (const value of raw) {
    const joint = readChestJoint(value)
    if (!joint) return undefined
    chest.push(joint)
  }
  return chest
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
  const chest = value.chest === undefined ? defaultChest(body) : readChest(value.chest)
  if (!chest) return undefined
  return { ...body, eyes, chest, gesture, lift, direction }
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
