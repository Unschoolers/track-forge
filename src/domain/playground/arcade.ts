/** Transport contract shared by the game, dashboard and Functions. No game runtime imports. */
export const MAX_ARCADE_LEVEL_BYTES = 1_950_000
export const MAX_ARCADE_LABEL = 80
export const MAX_BOARD_ENTRIES = 10
export const ARCADE_KINDS = ['time-bomb', 'coin-rush', 'precision-jump'] as const
export type ArcadeKind = (typeof ARCADE_KINDS)[number]
export function isArcadeKind(value: unknown): value is ArcadeKind {
  return ARCADE_KINDS.some(kind => kind === value)
}

export interface ArcadeCard {
  readonly kind: ArcadeKind
  readonly name: string
  readonly revision: string
}

export interface ArcadeDraft extends ArcadeCard {
  readonly createdAt: number
}

export interface ArcadeCatalog {
  readonly live: readonly ArcadeCard[]
}

export interface ArcadeStudio extends ArcadeCatalog {
  readonly drafts: readonly ArcadeDraft[]
}

export interface ArcadeCourse extends ArcadeCard {
  /** Encoded track and objectives, validated on both sides of the network. */
  readonly level: unknown
}

/** Only the server may derive these values for leaderboard writes. */
export interface ArcadeScore {
  readonly count: number
  readonly timeMs: number
  readonly distance: number
}

export interface ArcadeEntry extends ArcadeScore {
  readonly name: string
  readonly mine: boolean
}

export interface ArcadeBoard {
  readonly revision: string
  readonly entries: readonly ArcadeEntry[]
  readonly best?: ArcadeScore
}
