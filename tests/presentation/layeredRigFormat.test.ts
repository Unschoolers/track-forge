import { describe, expect, it } from 'vitest'
import { createStoredZip, type ZipEntry } from '@/infrastructure/export/storedZip'
import { decodeWheelRig, encodeWheelRig, validateLayeredRigManifest, validLayerMeshPositions, type LayeredRigManifest, type LayeredRigLayer } from '@/presentation/racerMotion/layeredRigFormat'

// Small 2 × 1 transparent PNG, independent of production artwork.
const IMAGE = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII='), char => char.charCodeAt(0))
const SHA = '4f1d8b4e95d197d0af7d756eca95dfd6cf7e0c52628b05004db009d7a591146a'
const MESH: LayeredRigLayer['mesh'] = { vertices: [[0, 0], [1, 0], [0, 1], [1, 1]], triangles: [[0, 1, 2], [1, 3, 2]] }
const BASE: LayeredRigLayer = {
  id: 'base', image: 'layers/base.png', parent: null, x: 0, y: 0, width: 2, height: 1,
  pivot: { x: 1, y: 0.5 }, joints: [{ id: 'HP', x: 1, y: 0.5 }],
  mesh: MESH, animation: { idleDegrees: 1, tapDegrees: 2 },
}
const HEAD: LayeredRigLayer = { ...BASE, id: 'head', image: 'layers/head.png', parent: 'base', joints: [{ id: 'HD', x: 1, y: 0.5 }] }
const MANIFEST: LayeredRigManifest = {
  format: 'wheeligans-wheelrig', version: 1,
  source: { key: 'src/assets/red.png', sha256: SHA, image: 'original.png', width: 2, height: 1 },
  layers: [BASE, HEAD],
}
const FILES: readonly ZipEntry[] = [MANIFEST.source.image, BASE.image, HEAD.image].map(name => ({ name, bytes: IMAGE }))
function archive(manifest: unknown = MANIFEST, files = FILES) {
  return createStoredZip([{ name: 'rig.json', bytes: new TextEncoder().encode(JSON.stringify(manifest)) }, ...files])
}

describe('layered .wheelrig packages', () => {
  it('decodes original artwork and independent layer files, then round-trips edits', async () => {
    const pkg = await decodeWheelRig(archive())
    const head: LayeredRigLayer = {
      ...HEAD, x: -1, mesh: { ...MESH, positions: [[0.1, 0], [1, 0], [0, 1], [1, 1]] },
      animation: { idleDegrees: 3, tapDegrees: 10 },
    }
    const edited = { ...MANIFEST, layers: [BASE, head] }
    expect(pkg.manifest).toEqual(MANIFEST)
    expect(await decodeWheelRig(encodeWheelRig(pkg, edited))).toEqual({ manifest: edited, files: FILES })
    expect(() => encodeWheelRig(pkg, { ...MANIFEST, source: { ...MANIFEST.source, key: 'src/assets/green.png' } })).toThrow(/source identity/)
  })

  it('preserves existing archives and round-trips explicit chest motion', async () => {
    const legacy = archive()
    const pkg = await decodeWheelRig(legacy)
    expect(encodeWheelRig(pkg)).toEqual(legacy)
    const chest = { ...BASE, joints: [{ id: 'LB', x: 1, y: .5, motion: { idle: 0, tap: 77.5 } }] }
    const manifest = { ...MANIFEST, layers: [chest, HEAD] }
    expect((await decodeWheelRig(encodeWheelRig(pkg, manifest))).manifest).toEqual(manifest)
  })

  it('rejects chest motion outside the slider range and rejects it on a non-chest joint', () => {
    const joint = { id: 'leftChest', x: 1, y: .5, motion: { idle: 40, tap: 101 } }
    const withJoint = (value: typeof joint) => ({ ...MANIFEST, layers: [{ ...BASE, joints: [value] }, HEAD] })
    expect(() => validateLayeredRigManifest(withJoint(joint))).toThrow(/chest tap motion/)
    expect(() => validateLayeredRigManifest(withJoint({ ...joint, id: 'HP' }))).toThrow(/chest motion joint/)
  })

  it('rejects a missing, unexpected, malformed or incorrectly sized image', async () => {
    await expect(decodeWheelRig(archive(MANIFEST, FILES.slice(0, -1)))).rejects.toThrow(/missing/)
    await expect(decodeWheelRig(archive(MANIFEST, [...FILES, { name: 'extra.png', bytes: IMAGE }]))).rejects.toThrow(/unexpected/)
    const corrupt = FILES.map(file => file.name === HEAD.image ? { ...file, bytes: new Uint8Array(20) } : file)
    await expect(decodeWheelRig(archive(MANIFEST, corrupt))).rejects.toThrow(/PNG/)
    await expect(decodeWheelRig(archive({ ...MANIFEST, layers: [BASE, { ...HEAD, height: 2 }] }))).rejects.toThrow(/dimensions/)
  })

  it('authenticates the checksum of the original image bytes', async () => {
    const wrongHash = { ...MANIFEST, source: { ...MANIFEST.source, sha256: '0'.repeat(64) } }
    await expect(decodeWheelRig(archive(wrongHash))).rejects.toThrow(/checksum/)
  })

  it('rejects unsafe names, duplicate identities, and parent cycles or forward references', () => {
    expect(() => validateLayeredRigManifest({ ...MANIFEST, layers: [HEAD, BASE] })).toThrow(/parent order/)
    expect(() => validateLayeredRigManifest({ ...MANIFEST, layers: [BASE, { ...HEAD, id: BASE.id }] })).toThrow(/duplicate/)
    expect(() => validateLayeredRigManifest({ ...MANIFEST, layers: [BASE, { ...HEAD, image: 'layers/../oops.png' }] })).toThrow(/layer image/)
    expect(() => validateLayeredRigManifest({ ...MANIFEST, layers: [BASE, { ...HEAD, joints: [...HEAD.joints, ...HEAD.joints] }] })).toThrow(/duplicate/)
  })

  it('checks mesh indices and prevents inversion of edited triangles', () => {
    const invalidMesh = { ...MESH, triangles: [[0, 1, 4]] }
    expect(() => validateLayeredRigManifest({ ...MANIFEST, layers: [BASE, { ...HEAD, mesh: invalidMesh }] })).toThrow(/index/)
    const folded: LayeredRigLayer['mesh'] = { ...MESH, positions: [[1, 1], [1, 0], [0, 1], [1, 1]] }
    expect(validLayerMeshPositions(folded)).toBe(false)
    expect(() => validateLayeredRigManifest({ ...MANIFEST, layers: [BASE, { ...HEAD, mesh: folded }] })).toThrow(/folded/)
    expect(validLayerMeshPositions({ ...MESH, positions: [[-0.1, 0], [1, 0], [0, 1], [1, 1]] })).toBe(true)
  })

  it('enforces dimensions, layer count, finite coordinates, and animation range', () => {
    expect(() => validateLayeredRigManifest({ ...MANIFEST, layers: [BASE] })).toThrow(/layer count/)
    expect(() => validateLayeredRigManifest({ ...MANIFEST, source: { ...MANIFEST.source, width: 2049 } })).toThrow(/width/)
    expect(() => validateLayeredRigManifest({ ...MANIFEST, layers: [BASE, { ...HEAD, x: Infinity }] })).toThrow(/coordinate/)
    expect(() => validateLayeredRigManifest({ ...MANIFEST, layers: [BASE, { ...HEAD, animation: { idleDegrees: 100, tapDegrees: 20 } }] })).toThrow(/idle degrees/)
  })
})
