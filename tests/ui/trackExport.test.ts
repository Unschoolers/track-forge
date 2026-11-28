import { expect, it } from 'vitest'
import { serializeTrack } from '@/infrastructure/export/trackExport'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
it('exports all authored track data in a portable versioned JSON file', () => {
 const track=createStarterTrack(asTrackId('export'),1)
 const result=serializeTrack({...track,name:'Ramp / debug'})
 expect(result.filename).toBe('Ramp-debug.trackforge')
 const parsed=JSON.parse(result.content)
 expect(parsed.format).toBe('trackforge-track')
 expect(parsed.formatVersion).toBe(1)
 expect(parsed.track).toEqual({...track,name:'Ramp / debug'})
})

it('uses unsigned format version 5 for level-two terrain and for level-two jump tracks', () => {
 const track=createStarterTrack(asTrackId('export-level-two'),1)
 const terrain = { cellSize: 32, cells: [{ column: 1, row: 2, kind: 'hill', level: 2 }] }
 const result=serializeTrack({...track,terrain} as unknown as typeof track)
 expect(JSON.parse(result.content).formatVersion).toBe(5)
 const jumpTrack = { ...track, terrain, points: track.points.map((point,index) =>
   index === 2 ? { ...point, structure: 'jump' as const } : point) }
 expect(JSON.parse(serializeTrack(jumpTrack as unknown as typeof track).content).formatVersion).toBe(5)
})
