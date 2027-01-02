import type { AvatarPlacement } from '@/application/avatarPlacement'
import type { ReadPoster } from '@/ui/modals/promotion'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'

export type HomeMode = 'solo' | 'cup' | 'multiplayer' | 'arcade'
export type UpdateArcade = (count: number, open: () => Promise<void>) => void

export interface HomeActions {
  readonly profile?: () => void
  readonly geometry?: TrackGeometryService
  readonly lobby?: { mode?: HomeMode }
  readonly bindArcade?: (update: UpdateArcade) => void
  readonly guest?: boolean
  readonly edit: () => void
  readonly race: () => void
  readonly raceAgain: () => void
  readonly discover?: (() => void) | undefined
  readonly nearby?: (() => void) | undefined
  readonly garage?: () => void
  readonly shop?: () => void
  readonly collection?: () => void
  readonly inbox?: (() => void) | undefined
  readonly friends?: ((requests?: true) => void) | undefined
  readonly unreadInbox?: number
  readonly pendingFriends?: number
  readonly forgePass?: () => void
  readonly readPoster?: ReadPoster | undefined
  readonly quests?: () => void
  readonly career?: () => void
  readonly cup?: () => void
  readonly resumeCup?: () => void
  readonly selectBackground?: (backgroundId: string | null) => Promise<void>
  readonly placeRacer?: (placement: AvatarPlacement) => boolean
  readonly options: () => void
  readonly updates?: (() => void) | undefined
}
