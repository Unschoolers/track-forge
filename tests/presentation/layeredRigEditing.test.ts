import { describe, expect, it } from 'vitest'
import { chestMotion, editPoint, moveLayerEditPoint, setChestMotion, setLayerAnimation, resetRigLayer, type LayerEditSelection } from '@/presentation/racerMotion/layeredRigEditing'
import type { LayeredRigLayer, LayeredRigManifest } from '@/presentation/racerMotion/layeredRigFormat'

const layer: LayeredRigLayer = {
  id: 'head', image: 'layers/head.png', parent: null, x: 20, y: 30, width: 40, height: 40,
  pivot: { x: 40, y: 50 }, joints: [{ id: 'LE', x: 30, y: 40 }],
  mesh: { vertices: [[0, 0], [1, 0], [0, 1]], triangles: [[0, 1, 2]] },
  animation: { idleDegrees: 1, tapDegrees: 3 },
}
const manifest: LayeredRigManifest = {
  format: 'wheeligans-wheelrig', version: 1,
  source: { key: 'src/assets/test.png', sha256: '0'.repeat(64), image: 'original.png', width: 100, height: 100 },
  layers: [layer, { ...layer, id: 'hair', parent: 'head', image: 'layers/hair.png' }],
}
const selection: LayerEditSelection = { layerId: 'head', mode: 'placement', pointId: 'placement' }

describe('layered rig editing', () => {
  it('moves only the selected layer and its source-space anchors', () => {
    const next = moveLayerEditPoint(manifest, selection, { x: 30, y: 50 })
    expect(next.layers[0]).toMatchObject({ x: 30, y: 50, pivot: { x: 50, y: 70 }, joints: [{ id: 'LE', x: 40, y: 60 }] })
    expect(next.layers[1]).toBe(manifest.layers[1])
  })
  it('moves a joint without moving the layer texture', () => {
    const joint = { ...selection, mode: 'joints', pointId: 'joint:LE' } as const
    const next = moveLayerEditPoint(manifest, joint, { x: 31, y: 42 })
    expect(editPoint(next, joint)).toMatchObject({ x: 31, y: 42 })
    expect(next.layers[0]).toMatchObject({ x: 20, y: 30, mesh: layer.mesh })
  })
  it('keeps texture UVs when moving a vertex and rejects inverted triangles', () => {
    const vertex = { ...selection, mode: 'mesh', pointId: 'vertex:0' } as const
    const next = moveLayerEditPoint(manifest, vertex, { x: 24, y: 34 })
    expect(next.layers[0]?.mesh.vertices).toBe(layer.mesh.vertices)
    expect(next.layers[0]?.mesh.positions?.[0]).toEqual([.1, .1])
    expect(moveLayerEditPoint(manifest, vertex, { x: 60, y: 70 })).toBe(manifest)
  })
  it('clamps motion intensity per layer and restores just that layer', () => {
    const next = setLayerAnimation(manifest, 'head', 'tapDegrees', 100)
    expect(next.layers[0]?.animation.tapDegrees).toBe(30)
    const hair = setLayerAnimation(next, 'hair', 'idleDegrees', 5)
    const reset = resetRigLayer(hair, manifest, 'head')
    expect(reset.layers[0]).toBe(layer)
    expect(reset.layers[1]?.animation.idleDegrees).toBe(5)
  })
  it('updates one chest anchor while preserving the other anchor and the layer motion', () => {
    const left = { id: 'leftChest', x: 30, y: 40 }
    const right = { id: 'RB', x: 60, y: 40 }
    const torso = { ...layer, id: 'torso', joints: [left, right] }
    const initial = { ...manifest, layers: [torso] }
    const edited = setChestMotion(initial, 'torso', 'joint:leftChest', 'tap', 150)
    expect(edited.layers[0]?.joints).toEqual([{ ...left, motion: { idle: chestMotion(left)?.idle, tap: 100 } }, right])
    expect(edited.layers[0]?.joints[1]).toBe(right)
    expect(edited.layers[0]?.animation).toBe(torso.animation)
    expect(setChestMotion(edited, 'torso', 'leftChest', 'tap', 100)).toBe(edited)
    expect(setChestMotion(edited, 'torso', 'RB', 'idle', NaN)).toBe(edited)
  })
})
