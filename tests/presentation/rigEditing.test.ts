import { describe, expect, test } from 'vitest'
import { racerRigs } from '@/presentation/racerMotion/rig'
import {
  decodeRigProfile, defaultRigProfile, encodeRigProfile, loadRigProfile, moveRigLandmark, rigLandmarks,
  saveRigProfile, setRigChest, setRigChestCount, setRigDirection, setRigEye, setRigEyeCount, setRigGesture, setRigIntensity, setRigLift,
} from '@/presentation/racerMotion/rigEditing'

const redKey = 'src/assets/avatars/s1-red.webp'

describe('racer rig editing', () => {
  test('initializes with the fitted pose for each exact source path', () => {
    for (const [key, rig] of Object.entries(racerRigs)) {
      expect(defaultRigProfile(key)).toEqual({ rig, intensity: 1 })
    }
    expect(defaultRigProfile('new-art@revision').rig.eyes).toHaveLength(2)
    expect(defaultRigProfile('new-art@revision').rig.chest).toHaveLength(2)
  })

  test('moves landmarks without mutating presets or letting torso points cross', () => {
    const initial = defaultRigProfile(redKey)
    const head = moveRigLandmark(initial, 'head', -40, 560)
    expect(head.rig.head).toEqual([0, initial.rig.neck[1] - 12])
    const neck = moveRigLandmark(head, 'neck', 430, -40)
    expect(neck.rig.neck).toEqual([420, head.rig.head[1] + 12])
    const hip = moveRigLandmark(neck, 'hip', 250, -40)
    expect(hip.rig.hip).toEqual([250, neck.rig.neck[1] + 12])
    expect(defaultRigProfile(redKey)).toEqual(initial)
  })

  test('moves a visible eye and lets the user adjust eye count and shape', () => {
    let profile = setRigEyeCount(defaultRigProfile(redKey), 0)
    expect(rigLandmarks(profile).map(point => point.id)).toEqual(['hip', 'neck', 'head', 'hair', 'reach', 'prop', 'chest0', 'chest1'])
    profile = setRigEyeCount(profile, 2)
    profile = moveRigLandmark(profile, 'eye1', 75, 100)
    profile = setRigEye(profile, 1, 40, -3)
    expect(profile.rig.eyes[1]).toEqual([75, 100, 14, -0.9])
    expect(setRigEyeCount(profile, 1).rig.eyes).toHaveLength(1)
  })

  test('enforces finite bounded intensities and secondary motion values', () => {
    const profile = defaultRigProfile(redKey)
    expect(setRigIntensity(profile, 2).intensity).toBe(1)
    expect(setRigIntensity(profile, -1).intensity).toBe(0)
    expect(setRigIntensity(profile, NaN)).toBe(profile)
    expect(moveRigLandmark(profile, 'hip', NaN, Infinity)).toBe(profile)
    expect(setRigGesture(profile, -100, 100).rig.gesture).toEqual([-16, 16])
    expect(setRigLift(profile, 100).rig.lift).toEqual(14)
    expect(setRigDirection(profile, -1).rig.direction).toEqual(-1)
  })

  test('edits each chest anchor independently and disables them explicitly', () => {
    const initial = defaultRigProfile(redKey)
    let profile = moveRigLandmark(initial, 'chest0', 110, 150)
    profile = setRigChest(profile, 0, 80, -0.5)
    expect(profile.rig.chest?.[0]).toEqual([110, 150, 50, 0])
    expect(profile.rig.chest?.[1]).toEqual(initial.rig.chest?.[1])
    profile = setRigChest(profile, 1, 1, 2)
    expect(profile.rig.chest?.[1]?.slice(2)).toEqual([15, 1])
    expect(setRigChest(profile, 1, NaN, 1)).toBe(profile)
    const one = setRigChestCount(profile, 1)
    expect(one.rig.chest).toEqual([profile.rig.chest?.[0]])
    expect(setRigChestCount(one, 2).rig.chest?.[0]).toEqual(profile.rig.chest?.[0])
    const disabled = setRigChestCount(profile, 0)
    expect(disabled.rig.chest).toEqual([])
    expect(rigLandmarks(disabled).some(point => point.id.startsWith('chest'))).toBe(false)
    expect(decodeRigProfile(encodeRigProfile(disabled))).toEqual(disabled)
  })

  test('migrates existing v1 rig profiles from their edited torso while preserving every setting', () => {
    const current = setRigIntensity(moveRigLandmark(defaultRigProfile(redKey), 'hip', 260, 330), 0.3)
    const { chest: _chest, ...legacyRig } = current.rig
    const migrated = decodeRigProfile(JSON.stringify({ version: 1, intensity: current.intensity, rig: legacyRig }))
    const expected = setRigChestCount({ ...current, rig: { ...legacyRig, chest: [] } }, 2)
    expect(migrated).toEqual(expected)
    expect(migrated?.rig.chest).toHaveLength(2)
    for (const [x, y, radius, strength] of migrated?.rig.chest ?? []) {
      expect(x).toBeGreaterThan(0)
      expect(x).toBeLessThan(420)
      expect(y).toBeGreaterThan(legacyRig.neck[1])
      expect(y).toBeLessThan(legacyRig.hip[1])
      expect(radius).toBeGreaterThanOrEqual(15)
      expect(radius).toBeLessThanOrEqual(50)
      expect(strength).toBe(0.45)
    }
    expect(decodeRigProfile(encodeRigProfile(expected))).toEqual(expected)
  })

  test('rejects malformed or oversized chest anchors, including corrupt persisted data', () => {
    const profile = defaultRigProfile(redKey)
    const anchor = [100, 150, 30, 0.5]
    for (const chest of [null, 'invalid', [anchor, anchor, anchor], [[100, 150, 14, 0.3]], [[100, 150, 30, 1.01]], [[421, 150, 30, 0.3]], [[100, 561, 30, 0.3]], [[100, 150, 30]], [[100, 150, '30', 0.5]]]) {
      const json = JSON.stringify({ version: 1, intensity: profile.intensity, rig: { ...profile.rig, chest } })
      expect(decodeRigProfile(json)).toBeUndefined()
      expect(() => loadRigProfile({ getItem: () => json }, redKey)).toThrow('invalid')
    }
  })

  test('round-trips edited and fitted profiles', () => {
    for (const key of Object.keys(racerRigs)) {
      const profile = setRigIntensity(moveRigLandmark(defaultRigProfile(key), 'hair', 10, 10), 0.6)
      expect(decodeRigProfile(encodeRigProfile(profile))).toEqual(profile)
    }
  })

  test('rejects malformed JSON, unsupported versions and invalid range or geometry', () => {
    const profile = defaultRigProfile(redKey)
    expect(decodeRigProfile('{')).toBeUndefined()
    expect(decodeRigProfile(JSON.stringify({ ...profile, version: 2 }))).toBeUndefined()
    expect(decodeRigProfile(JSON.stringify({ ...profile, version: 1, intensity: '1' }))).toBeUndefined()
    expect(decodeRigProfile(JSON.stringify({ ...profile, version: 1, rig: { ...profile.rig, neck: profile.rig.head } }))).toBeUndefined()
    expect(decodeRigProfile(JSON.stringify({ ...profile, version: 1, rig: { ...profile.rig, eyes: [[230, 10, 0, 0]] } }))).toBeUndefined()
  })

  test('saves only the exact artwork revision, without changing another pose', () => {
    const values = new Map<string, string>()
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
    const changed = setRigIntensity(defaultRigProfile('a@1'), 0.45)
    saveRigProfile(storage, 'a@1', changed)
    expect(loadRigProfile(storage, 'a@1')).toEqual(changed)
    expect(loadRigProfile(storage, 'a@2')).toEqual(defaultRigProfile('a@2'))
    expect(() => loadRigProfile({ getItem: () => '{' }, 'a@1')).toThrow('invalid')
    expect(() => saveRigProfile({ setItem: () => { throw new Error('quota') } }, 'a@1', changed)).toThrow('quota')
  })
})
