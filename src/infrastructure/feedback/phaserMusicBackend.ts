import type Phaser from 'phaser'
import type { MusicBackend, MusicSound } from './musicPlayer'

/** Do not fall back to HTML media playback: it may take Android audio focus. */
export class PhaserMusicBackend implements MusicBackend {
  private readonly managers = new Map<MusicSound, Phaser.Sound.WebAudioSoundManager>()

  constructor(private readonly getManager: () => Phaser.Sound.WebAudioSoundManager | undefined) {}

  async load(url: string): Promise<MusicSound> {
    const manager = this.getManager()
    if (!manager) throw new Error('Phaser Web Audio is unavailable')
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Music request failed: ${response.status}`)
    const buffer = await manager.context.decodeAudioData(await response.arrayBuffer())
    if (this.getManager() !== manager) throw new Error('Phaser audio shut down during decoding')
    const cache = manager.game.cache.audio
    cache.add(url, buffer)
    try {
      const sound = manager.add(url, { loop: true, volume: 0 })
      this.managers.set(sound, manager)
      return sound
    } catch (error) {
      cache.remove(url)
      throw error
    }
  }

  release(url: string, sound: MusicSound): void {
    const manager = this.managers.get(sound)
    this.managers.delete(sound)
    if (manager && this.getManager() === manager) {
      sound.destroy()
      manager.game.cache.audio.remove(url)
    }
  }
}
