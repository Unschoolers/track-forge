// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowserMusicPlayer, type MusicSound } from '@/infrastructure/feedback/musicPlayer'

class FakeSound implements MusicSound {
  isPlaying = false
  isPaused = false
  seek = 0
  volume = 0
  play = vi.fn((config: { loop: boolean; volume: number; seek: number }) => {
    this.isPlaying = true
    this.isPaused = false
    this.seek = config.seek
    this.volume = config.volume
    return true
  })
  pause = vi.fn(() => {
    if (!this.isPlaying) return false
    this.isPlaying = false
    this.isPaused = true
    return true
  })
  resume = vi.fn(() => {
    if (!this.isPaused) return false
    this.isPlaying = true
    this.isPaused = false
    return true
  })
  setVolume = vi.fn((volume: number) => { this.volume = volume })
  destroy = vi.fn(() => { this.isPlaying = false })
}

type Track = 'menu' | 'race' | 'other'

describe('race music transitions', () => {
  const decks = new Map<string, FakeSound>()
  const load = vi.fn(async (url: string) => {
    const sound = new FakeSound()
    decks.set(url, sound)
    return sound
  })
  const release = vi.fn((url: string, sound: MusicSound) => {
    sound.destroy()
    decks.delete(url)
  })
  let music: BrowserMusicPlayer<Track>

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame'] })
    load.mockClear()
    release.mockClear()
    music = new BrowserMusicPlayer({ menu: 'menu.mp3', race: 'race.mp3', other: 'other.mp3' }, { load, release })
    music.setVolume(1)
    music.unlock()
  })

  afterEach(() => {
    music.destroy()
    decks.clear()
    vi.useRealTimers()
  })

  async function advance(milliseconds: number): Promise<void> {
    await Promise.resolve()
    await Promise.resolve()
    vi.advanceTimersByTime(milliseconds)
  }

  function deckFor(track: Track): FakeSound {
    const deck = decks.get(track + '.mp3')
    if (!deck) throw new Error('No sound for ' + track)
    return deck
  }

  it('overlaps tracks and releases the outgoing decoded buffer after fading', async () => {
    music.setTrack('menu')
    await advance(0)
    const menu = deckFor('menu')
    expect(menu.volume).toBe(1)
    music.setTrack('race')
    await advance(750)
    const race = deckFor('race')
    expect(menu.isPlaying).toBe(true)
    expect(race.isPlaying).toBe(true)
    expect(menu.volume).toBeCloseTo(0.5, 1)
    expect(race.volume).toBeCloseTo(0.5, 1)
    await advance(800)
    expect(menu.isPlaying).toBe(false)
    expect(release).toHaveBeenCalledWith('menu.mp3', menu)
    expect(race.volume).toBe(1)
  })

  it('keeps the playhead through results and the next race', async () => {
    music.setTrack('race')
    await advance(0)
    const race = deckFor('race')
    race.seek = 52
    music.setTrack('race', 0.65)
    await advance(400)
    expect(race.volume).toBe(0.65)
    music.setTrack('race')
    await advance(400)
    expect(race.volume).toBe(1)
    expect(race.seek).toBe(52)
    expect(race.play).toHaveBeenCalledTimes(1)
    expect(race.pause).not.toHaveBeenCalled()
  })

  it('stops outgoing music in the background and resumes only the selected song', async () => {
    music.setTrack('menu')
    await advance(0)
    const menu = deckFor('menu')
    music.setTrack('race')
    await advance(300)
    const race = deckFor('race')
    race.seek = 17
    music.setForeground(false)
    expect(menu.isPlaying).toBe(false)
    expect(race.isPlaying).toBe(false)
    music.setForeground(true)
    await advance(0)
    expect(menu.isPlaying).toBe(false)
    expect(race.isPlaying).toBe(true)
    expect(race.seek).toBe(17)
    expect(race.volume).toBe(1)
  })

  it('never retains more than two decoded songs during rapid track changes', async () => {
    music.setTrack('menu')
    await advance(0)
    music.setTrack('race')
    await advance(300)
    music.setTrack('other')
    await advance(0)
    expect(decks.size).toBe(2)
    await advance(1600)
    expect([...decks.keys()]).toEqual(['other.mp3'])
  })

  it('releases a late decode without playing it after the game backgrounds', async () => {
    let resolve!: (sound: FakeSound) => void
    load.mockImplementationOnce(() => new Promise<FakeSound>(done => { resolve = done }))
    music.setTrack('race')
    music.setForeground(false)
    const sound = new FakeSound()
    resolve(sound)
    await advance(0)
    expect(sound.play).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledWith('race.mp3', sound)
  })

  it('does not load muted music and restores its playhead when unmuted', async () => {
    music.setVolume(0)
    music.setTrack('race')
    await advance(0)
    expect(load).not.toHaveBeenCalled()
    music.setVolume(1)
    await advance(0)
    const race = deckFor('race')
    race.seek = 12
    music.setVolume(0)
    expect(race.isPaused).toBe(true)
    music.setVolume(1)
    expect(race.isPlaying).toBe(true)
    expect(race.seek).toBe(12)
  })
})
