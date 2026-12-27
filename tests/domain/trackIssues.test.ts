import { describe, expect, it } from 'vitest'
import { asTrackId, type Track } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { trackIssues, validateTrack } from '@/domain/track/trackValidation'

const stage: Track = {
  id: asTrackId('validation-stage'),
  name: 'Validation stage',
  version: 8,
  routeKind: 'point-to-point',
  points: [
    { id: 'approach', x: 0, y: 0, surface: 'street' },
    { id: 'first-jump', x: 120, y: 0, surface: 'street', structure: 'jump' },
    { id: 'first-landing', x: 280, y: 0, surface: 'street' },
    { id: 'second-jump', x: 520, y: 0, surface: 'street', structure: 'jump' },
    { id: 'second-landing', x: 700, y: 0, surface: 'street' },
    { id: 'finish', x: 1500, y: 0, surface: 'street' },
  ],
  trees: [],
  terrain: EMPTY_TERRAIN,
  lighting: 'day',
  recoveryCheckpoints: [0.8],
  createdAt: 1,
  updatedAt: 1,
}

describe('trackIssues', () => {
  it('locates independent wet ramps once each and retains the checkpoint problem', () => {
    const track: Track = {
      ...stage,
      recoveryCheckpoints: [],
      terrain: { cellSize: 32, cells: [
        { column: 5, row: 0, kind: 'water' },
        { column: 18, row: 0, kind: 'water' },
      ] },
    }
    const { path } = buildTrackGeometry(track)
    const issues = trackIssues(track, path)
    expect(issues.filter(issue => issue.message.includes('dry terrain'))).toEqual([
      expect.objectContaining({ sectionId: 'first-jump', position: expect.objectContaining({ x: expect.any(Number) }) }),
      expect.objectContaining({ sectionId: 'second-jump', position: expect.objectContaining({ x: expect.any(Number) }) }),
    ])
    expect(issues).toContainEqual({ message: 'Incomplete track · Add a checkpoint in the editor' })
    expect(validateTrack(track, path.totalLength, path)).toMatchObject({
      code: 'invalid-jump',
      message: 'Jump ramps must be placed on dry terrain.',
    })
  })

  it('locates separate invalid splits even when their alternate roads could not be compiled', () => {
    const track: Track = { ...stage, splits: [
      {
        id: 'backwards',
        entry: { sectionId: 'first-landing', fraction: 0.5 },
        exit: { sectionId: 'first-jump', fraction: 0.5 },
        interior: [{ x: 375, y: -150, surface: 'street' }],
      },
      {
        id: 'stale-anchor',
        entry: { sectionId: 'removed', fraction: 0.5 },
        exit: { sectionId: 'second-landing', fraction: 0.25 },
        interior: [{ x: 850, y: -150, surface: 'street' }],
      },
    ] }
    const { path } = buildTrackGeometry(track)
    expect(trackIssues(track, path)).toEqual([
      expect.objectContaining({ sectionId: 'second-landing', message: 'Reattach the split endpoints to the main road' }),
      expect.objectContaining({ sectionId: 'first-landing', message: 'Rejoin after the split' }),
    ])
    expect(validateTrack(track, path.totalLength, path)).toMatchObject({
      code: 'invalid-split',
      message: 'Split endpoints need unique road section IDs',
    })
  })

  it('reports no problems on a race-ready stage', () => {
    const { path } = buildTrackGeometry(stage)
    expect(trackIssues(stage, path)).toEqual([])
  })

  it('places a split crossing marker near the crossing instead of the junction', () => {
    const track: Track = {
      ...stage,
      points: [
        { id: 'straight', x: 0, y: 0, surface: 'street' },
        { id: 'finish', x: 1500, y: 0, surface: 'street' },
      ],
      splits: [{
        id: 'crossing',
        entry: { sectionId: 'straight', fraction: 0.15 },
        exit: { sectionId: 'straight', fraction: 0.7 },
        interior: [{ x: 440, y: -150, surface: 'street' }, { x: 740, y: 150, surface: 'street' }],
      }],
    }
    const { path } = buildTrackGeometry(track)
    const [issue] = trackIssues(track, path)
    expect(issue).toMatchObject({ message: 'The alternate road crosses another road', sectionId: 'straight' })
    expect(issue?.position?.x).toBeGreaterThan(550)
    expect(issue?.position?.x).toBeLessThan(650)
  })

  it('tells the author how to fix missing track metadata without changing the race gate', () => {
    const track = { ...stage, name: ' ' }
    const { path } = buildTrackGeometry(stage)
    expect(trackIssues(track, path)).toEqual([{ message: 'Name the track in the editor menu' }])
    expect(validateTrack(track, path.totalLength, path)).toMatchObject({ code: 'invalid-data', message: 'Track data is invalid' })
  })
})
