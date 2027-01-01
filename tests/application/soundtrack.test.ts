import { describe, expect, it } from 'vitest'
import { selectSoundtrack } from '@/application/soundtrack'
import type { AppSnapshot } from '@/application/appState'
import { createCup } from '@/application/race/circuitCup'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'

const raceTrack = createStarterTrack(asTrackId('soundtrack'), 1)
const home: Pick<AppSnapshot, 'mode' | 'paused' | 'overlay' | 'cup' | 'tracks'> = {
  mode: 'home', paused: false, overlay: { type: 'none' }, tracks: [],
}
describe('soundtrack routing', () => {
  it('keeps menu music through race setup', () => {
    expect(selectSoundtrack(home, raceTrack)).toEqual({ track: 'menu', gain: 1 })
    expect(selectSoundtrack({ ...home, overlay: { type: 'race-setup' } }, raceTrack)).toEqual({ track: 'menu', gain: 1 })
  })

  it('keeps the editor song through editing and restores it after a test drive', () => {
    const editor = { ...home, mode: 'editor' } as const
    const song = { track: 'editor', gain: 1 }
    expect(selectSoundtrack(editor, null)).toEqual(song)
    expect(selectSoundtrack({ ...editor, overlay: { type: 'editor-menu' } }, null)).toEqual(song)
    const drive = { ...raceTrack, environmentId: 'desert' as const }
    expect(selectSoundtrack({ ...home, mode: 'race' }, drive)).toEqual({ track: 'desert', gain: 1 })
    expect(selectSoundtrack(editor, drive)).toEqual(song)
  })

  it.each(['grass', 'cityscape', 'desert', 'kids-room'] as const)('selects %s for race and pause without changing song', environmentId => {
    const track = { ...raceTrack, environmentId }
    const race = { ...home, mode: 'race' as const }
    expect(selectSoundtrack(race, track)).toEqual({ track: environmentId, gain: 1 })
    expect(selectSoundtrack({ ...race, paused: true }, track)).toEqual({ track: environmentId, gain: .65 })
    expect(selectSoundtrack(home, track)).toEqual({ track: 'menu', gain: 1 })
  })

  it('resolves final standings soundtrack from the saved official circuit instead of the current race', () => {
    const cup = createCup('blue', 'normal', ['official-harbor-grid'])
    const state = { ...home, overlay: { type: 'cup-final' } as const, cup }
    expect(selectSoundtrack(state, null)).toEqual({ track: 'cityscape', gain: .65 })
  })

  it('resolves a custom cup circuit from the library', () => {
    const track = { ...raceTrack, environmentId: 'kids-room' as const }
    const cup = createCup('blue', 'normal', [track.id])
    const state = { ...home, overlay: { type: 'cup-final' } as const, cup, tracks: [track] }
    expect(selectSoundtrack(state, null)).toEqual({ track: 'kids-room', gain: .65 })
  })
})
