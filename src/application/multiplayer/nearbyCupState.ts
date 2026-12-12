import type { Track } from '@/domain/model'
import { awardNearbyCupRound, nearbyCupStandings, type NearbyCupFinish } from './nearbyCupScoring'

/** One room's schedule and scores. Guests only receive the round index and total. */
export class NearbyCupState {
  index = 0
  total = 0
  laps = 2
  private tracks: readonly Track[] = []
  private scoredIndex = -1
  private points = new Map<number, number>()

  reset(tracks: readonly Track[] = [], laps = 2): void {
    this.tracks = [...tracks]
    this.total = tracks.length
    this.index = 0
    this.laps = laps
    this.scoredIndex = -1
    this.points.clear()
  }

  get next() { return this.tracks[this.index + 1] }

  standings(slots: Iterable<number>) {
    return nearbyCupStandings(slots, this.points)
  }

  score(standings: readonly NearbyCupFinish[]): void {
    if (!this.total || this.scoredIndex === this.index) return
    const awarded = awardNearbyCupRound(standings, this.points)
    if (!awarded) return
    this.points = awarded
    this.scoredIndex = this.index
  }

  snapshot(slots: Iterable<number>) {
    if (!this.total) return null
    return {
      index: this.index, total: this.total, finished: this.scoredIndex === this.index,
      standings: this.standings(slots), nextTrack: this.next?.name ?? null,
    }
  }
}
