import type { AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { SoloFixedCupBoard } from '@/domain/race/cupLeaderboard'
import type { WeeklyLeaderGhost } from '@/domain/race/weeklyCupGhost'

const LOADING_GHOST = 'Loading the world leader ghost…'

interface GhostRequest {
  readonly controller: AbortController
  readonly overlay: AppSnapshot['overlay']
  readonly owner: string | undefined
  readonly epoch: number | undefined
}

/** Loads a starting rival only while the original fixed Cup selection is active. */
export class FixedCupStart {
  private request: GhostRequest | undefined

  constructor(private readonly cloud: CloudProgressPort | undefined) {}

  get pending(): boolean { return this.request !== undefined }

  cancel(): void {
    this.request?.controller.abort()
    this.request = undefined
  }

  project(state: AppSnapshot): AppSnapshot {
    const request = this.request
    if (!request || (state.mode === 'home' && state.overlay === request.overlay && this.sameAccount(request))) return state
    this.cancel()
    return state.notice === LOADING_GHOST ? { ...state, notice: null } : state
  }

  private sameAccount(request: GhostRequest): boolean {
    return this.cloud?.snapshot()?.userId === request.owner && this.cloud?.accountEpoch?.() === request.epoch
  }

  async load(board: SoloFixedCupBoard, state: AppSnapshot, update: (state: AppSnapshot) => void,
    start: (leader: WeeklyLeaderGhost | null) => void): Promise<void> {
    const cloud = this.cloud
    if (!cloud?.fixedCupLeaderGhost || this.pending) return
    const request: GhostRequest = { controller: new AbortController(), overlay: state.overlay,
      owner: cloud.snapshot()?.userId, epoch: cloud.accountEpoch?.() }
    this.request = request
    update({ ...state, notice: LOADING_GHOST })
    const leader = await this.read(board, request)
    if (this.request !== request) return
    this.request = undefined
    if (this.sameAccount(request)) start(leader)
  }

  private async read(board: SoloFixedCupBoard, request: GhostRequest): Promise<WeeklyLeaderGhost | null> {
    try {
      return await this.cloud?.fixedCupLeaderGhost?.(board, request.controller.signal) ?? null
    } catch (error) {
      if (this.request === request && this.sameAccount(request)) console.warn('Could not load the fixed Cup leader ghost.', error)
      return null
    }
  }
}
