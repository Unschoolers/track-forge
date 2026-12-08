import { COMMUNITY_POLICY } from '@/domain/community/publicContentPolicy'
import { createNearbyRaceResults } from '@/ui/modals/nearbyRaceModal'
import { formatRaceTime } from '@/ui/format'
import type { AppSnapshot } from '@/application/appState'
import { createCupModal, nextCupPresentationBoundary } from '@/ui/modals/cupModal'
import { attachWeeklyCupHeroRank, createCupLeaderboardPanel } from '@/ui/components/cupLeaderboardPanel'
import { type CircuitCup, completedCupSubmission, cupRoundCount, cupPublicationKey, cupPublicationOwner, cupPublicationOpen, pendingCupPublications } from '@/application/race/circuitCup'
import { button, createUiSurface, element } from '@/ui/dom'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { garageRematchAvailable } from '@/application/race/raceSetup'
import { createResultsModal, createCupFinalModal } from '@/ui/modals/resultsModal'
import { updateStandings } from '@/ui/components/scoreboard'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { Track, CreatorGhostChallenge } from '@/domain/model'
import type { UiControllerPort, UiRuntime } from './uiHostPorts'

interface CupResultsPorts {
  getCleanup(): (() => void) | undefined
  setCleanup(cleanup: () => void): void
  isMounted(): boolean
  rerender(state: AppSnapshot): void
  openTrackShare(track: Track, challenge: CreatorGhostChallenge): void
  downloadNearbyDiagnostics(nearby: NearbyRace, includeRacePerformance: boolean): Promise<boolean>
  exportRaceDiagnostics(): Promise<void>
}

interface CupFinishNote {
  readonly publishing: boolean
  readonly published: boolean
  readonly expired: boolean
  readonly wrongAccount: boolean
  readonly archived: boolean
  readonly hasFinish: boolean
  readonly notice: AppSnapshot['notice']
}

function cupFinishNote(note: CupFinishNote): string {
  if (note.publishing) return 'Saving your result online…'
  if (note.archived && note.published) return 'Published · Your best was saved online.'
  if (note.expired) return 'Weekly Cup closed · Result remains saved locally.'
  if (note.wrongAccount) return 'Connect the original account to publish your result.'
  if (note.archived) return note.notice ?? (note.hasFinish ? 'Saved locally · Retry to enter the online leaderboard.' : 'Saved locally.')
  return 'Finish Cup saves your result. Choose whether to publish your name, score, time and any race replay.'
}

function pendingCupLabel(run: NonNullable<ReturnType<typeof completedCupSubmission>>, expired: boolean, wrongAccount: boolean): string {
  const names: Readonly<Record<string, string>> = {
    'weekly-v2': 'Weekly World Cup', 'weekly-v1': 'Legacy AI Weekly Cup', 'classic-v1': 'Classic Cup',
  }
  const name = names[run.board] ?? 'Curated Cup'
  const difficulty = run.board === 'weekly-v2' ? '' : ' · ' + run.difficulty
  const time = run.rounds.reduce((sum, round) => sum + round.timeMs, 0)
  const suffix = expired ? ' · Closed' : wrongAccount ? ' · Original account required' : ''
  return name + difficulty + ' · ' + formatRaceTime(time / 1000) + suffix
}

interface PendingCupContext {
  readonly publishing: boolean
  readonly owner: string | null | undefined
  readonly rememberedOwner: string | null | undefined
  readonly latest: CircuitCup | undefined
  readonly reconnectRequired: () => boolean | undefined
}

function pendingCupAvailability(cup: CircuitCup, context: PendingCupContext) {
  const expired = !cupPublicationOpen(cup)
  const bound = cupPublicationOwner(cup)
  const wrongAccount = Boolean(bound && bound !== context.owner)
  return {
    expired, wrongAccount,
    retryDisabled: Boolean(context.publishing || expired || !context.owner || context.reconnectRequired() || wrongAccount),
    discardDisabled: Boolean(context.publishing || (!expired && bound && bound !== context.rememberedOwner)),
    showRetry: !context.latest || cupPublicationKey(cup) !== cupPublicationKey(context.latest),
  }
}

/** Owns Cup publication and race results presentation; the host retains overlay lifecycle. */
export class CupResultsPresenter {
  constructor(
    private readonly controller: Pick<UiControllerPort, 'snapshot' | 'dispatch'>,
    private readonly runtime: Pick<UiRuntime, 'cloudProgress' | 'nearby' | 'geometry' | 'cloudSyncInfo' | 'raceSession' | 'feedback'>,
    private readonly ports: CupResultsPorts,
  ) {}

  private attachCupLeaderboard(modal: HTMLElement, state: AppSnapshot): HTMLElement {
    const panel = createCupLeaderboardPanel(this.runtime.cloudProgress, state.preferences.difficulty, 'weekly-v2')
    modal.querySelector('.modal-body')?.append(panel.element)
    const previous = this.ports.getCleanup()
    this.ports.setCleanup(() => { panel.cleanup(); previous?.() })
    return modal
  }

  private publishCompletedCup(index?: number): void {
    if (window.confirm('Publish this Cup result and accept the community rules?\n\n' + COMMUNITY_POLICY))
      this.controller.dispatch({ type: 'cup-publish-completed', ...(index === undefined ? {} : { index }) })
  }

  private finishCup(state: AppSnapshot): void {
    const cloud = this.runtime.cloudProgress
    const cup = state.cup
    const owner = cloud?.snapshot()?.userId
    const canPublish = cup && completedCupSubmission(cup) && cupPublicationOpen(cup) &&
      cup.index === cupRoundCount(cup) - 1 && owner && cloud?.publishCupResult && !cloud.requiresReconnect?.() &&
      (!cupPublicationOwner(cup) || cupPublicationOwner(cup) === owner)
    const localOnly = canPublish && !window.confirm('Publish this Cup result and accept the community rules? Cancel to finish without posting.\n\n' + COMMUNITY_POLICY)
    this.controller.dispatch({ type: 'next-cup-race', ...(localOnly ? { localOnly: true } : {}) })
  }

  private decorateCupFinish(modal: HTMLElement, state: AppSnapshot, archived = false): HTMLElement {
    const cup = archived ? state.cupProgress?.lastCompleted : state.cup
    const run = cup ? completedCupSubmission(cup) : undefined
    const owner = cup && cupPublicationOwner(cup)
    const wrongAccount = Boolean(owner && this.runtime.cloudProgress?.snapshot()?.userId !== owner)
    const expired = Boolean(cup && run && !cupPublicationOpen(cup))
    const finish = modal.querySelector<HTMLButtonElement>('[data-action="next-cup-race"]')
    if (finish) {
      finish.disabled = Boolean(state.cupPublishing || (archived && (wrongAccount || expired)))
      if (state.cupPublishing) finish.textContent = 'Publishing…'
    }
    if (run) {
      const status = element('p', 'cup-final-note')
      status.setAttribute('role', 'status')
      status.textContent = cupFinishNote({
        publishing: Boolean(state.cupPublishing), published: Boolean(state.cupProgress?.lastCompletedPublished),
        expired, wrongAccount, archived, hasFinish: Boolean(finish), notice: state.notice,
      })
      if (archived && !finish) modal.querySelector('.modal-body')?.append(status)
      else modal.querySelector('.modal-footer')?.prepend(status)
    }
    return modal
  }

  private appendPendingCupResults(modal: HTMLElement, state: AppSnapshot): void {
    const pending = pendingCupPublications(state.cupProgress)
    if (!pending.length) return
    const body = modal.querySelector('.modal-body')
    const list = createUiSurface('section', 'cup-pending-results', 'dense')
    list.append(element('h3', 'cup-lineup-heading', 'Saved results · ' + pending.length))
    const cloud = this.runtime.cloudProgress
    const owner = cloud?.snapshot()?.userId
    const context: PendingCupContext = {
      publishing: Boolean(state.cupPublishing), owner, rememberedOwner: owner ?? cloud?.rememberedUserId?.(),
      latest: state.cupProgress?.lastCompleted, reconnectRequired: () => cloud?.requiresReconnect?.(),
    }
    for (const [index, cup] of pending.entries()) {
      const run = completedCupSubmission(cup)
      if (!run) continue
      const row = element('div', 'cup-track-row')
      const availability = pendingCupAvailability(cup, context)
      const label = element('span', 'cup-track-name', pendingCupLabel(run, availability.expired, availability.wrongAccount))
      const retry = button('Retry', 'cup-pending-retry-' + index, () => this.publishCompletedCup(index), 'button')
      retry.disabled = availability.retryDisabled
      const discard = button('Discard', 'cup-pending-discard-' + index, () => {
        if (window.confirm('Remove this pending online result? Your local championship and earned rewards are unaffected.')) this.controller.dispatch({ type: 'cup-discard-publication', index })
      }, 'button')
      discard.disabled = availability.discardDisabled
      const actions = element('div', 'cup-track-actions')
      // The latest result already has its own primary retry in the footer.
      if (availability.showRetry) actions.append(retry)
      actions.append(discard)
      row.append(label, actions)
      list.append(row)
    }
    body?.append(list)
  }
  renderCupOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'cup' }>, close: () => void): HTMLElement | undefined {
    if (overlay.view === 'completed' && state.cupProgress?.lastCompleted) {
      const latest = state.cupProgress.lastCompleted
      const pending = pendingCupPublications(state.cupProgress)
      const latestKey = cupPublicationKey(latest)
      const modal = createCupFinalModal(latest,
        () => this.publishCompletedCup(), state.preferences.displayName,
        { close, retryable: pending.some(cup => cupPublicationKey(cup) === latestKey) })
      this.appendPendingCupResults(modal, state)
      return this.decorateCupFinish(modal, state, true)
    }
    const modal = createCupModal(state, {
      close,
      navigate: view => this.controller.dispatch({ type: 'cup-navigate', view }),
      difficulty: difficulty => this.controller.dispatch({ type: 'set-preferences', preferences: { ...this.controller.snapshot().preferences, difficulty } }),
      addTrack: () => this.controller.dispatch({ type: 'cup-add-track' }),
      loadCurated: () => this.controller.dispatch({ type: 'cup-load-curated' }),
      loadClassic: () => this.controller.dispatch({ type: 'cup-load-classic' }),
      removeTrack: (index) => this.controller.dispatch({ type: 'cup-remove-track', index }),
      moveTrack: (index, direction) => this.controller.dispatch({ type: 'cup-move-track', index, direction }),
      start: () => this.controller.dispatch({ type: 'start-cup' }),
      racerCards: () => this.controller.dispatch({ type: 'open-racer-cards' }),
      startWeekly: week => this.controller.dispatch({ type: 'start-weekly-cup', week }),
      resume: () => this.controller.dispatch({ type: 'resume-cup' }),
      ...(this.runtime.nearby ? { hostNearby: () => this.controller.dispatch({ type: 'host-nearby-cup' }) } : {}),
    }, this.runtime.geometry, { account: this.runtime.cloudProgress?.snapshot() ?? null,
      rememberedOwner: this.runtime.cloudProgress?.rememberedUserId?.() ?? undefined,
      reconnectRequired: this.runtime.cloudProgress?.requiresReconnect?.(),
      integrity: this.runtime.cloudSyncInfo?.().rewardIntegrity })
    if (overlay.view === 'completed') this.appendPendingCupResults(modal, state)
    if (overlay.view === 'leaderboard') return this.attachCupLeaderboard(modal, state)
    if (modal.dataset.cupView === 'hub' || modal.dataset.cupView === 'weekly') {
      this.ports.setCleanup(this.attachCupClock(modal))
    }
    return modal
  }
  private attachCupClock(modal: HTMLElement): () => void {
    const rankCleanup = modal.dataset.cupView === 'hub' ? attachWeeklyCupHeroRank(modal, this.runtime.cloudProgress) : undefined
    const now = Date.now()
    const boundary = nextCupPresentationBoundary(now)
    const timer = boundary === undefined ? undefined : setTimeout(() => {
      if (this.ports.isMounted() && modal.isConnected) this.ports.rerender(this.controller.snapshot())
    }, Math.max(0, boundary - now))
    return () => { clearTimeout(timer); rankCleanup?.() }
  }
  renderCupFinalOverlay(state: AppSnapshot): HTMLElement | undefined {
    return state.cup ? this.decorateCupFinish(createCupFinalModal(state.cup, () => this.finishCup(state), state.preferences.displayName), state) : undefined
  }
  private completedFriendChallenge(state: AppSnapshot): (() => void) | undefined {
    const { track, setup, result } = this.runtime.raceSession.snapshot()
    if (state.cup || !track || !setup || !result || result.outcome !== 'finished' ||
        result.featureLab || setup.previewSkin || setup.mode === 'nearby' || setup.mode === 'boost-practice' ||
        isSeededTrack(track) || (track.origin === 'imported' && !track.signedSource)) return undefined
    // Existing creator-ghost replies retain their dedicated Send back my time action.
    if (track.origin === 'imported' && track.creatorChallenge && setup.mode === 'ghost') return undefined
    const challenge = this.runtime.raceSession.creatorGhostChallenge?.(track, setup, true)
    return challenge ? () => this.ports.openTrackShare(track, challenge) : undefined
  }

  renderResultsOverlay(state: AppSnapshot): HTMLElement | undefined {
    const result = this.runtime.raceSession.snapshot().result
    if (!result) return undefined
    const nearby = this.runtime.nearby
    if (result.mode === 'nearby' && nearby) {
      const results = createNearbyRaceResults(nearby, result, {
        leave: () => this.controller.dispatch({ type: 'leave-nearby' }),
        race: () => this.controller.dispatch({ type: 'nearby-race-again' }),
        selectTrack: () => this.controller.dispatch({ type: 'nearby-select-next-track' }),
        downloadDiagnostics: () => this.ports.downloadNearbyDiagnostics(nearby, true),
      })
      this.ports.setCleanup(results.cleanup)
      return results.element
    }
    const modal = createResultsModal(result, {
      retry: () => this.controller.dispatch({ type: 'restart-race' }),
      exportRace: this.runtime.raceSession.diagnosticsReport ? () => { void this.ports.exportRaceDiagnostics() } : undefined,
      diagnosticsOpened: () => this.runtime.feedback.handle({ type: 'ui', emphasis: 'confirm' }),
      raceBestGhost: (() => {
        const { track, setup } = this.runtime.raceSession.snapshot()
        return track && setup && this.runtime.raceSession.ghostTime?.(track, setup) != null
          ? () => this.controller.dispatch({ type: 'race-best-ghost' }) : undefined
      })(),
      shareChallengeResult: (() => {
        const { track, setup } = this.runtime.raceSession.snapshot()
        if (track?.origin !== 'imported' || !track.creatorChallenge ||
            isSeededTrack(track) || setup?.mode !== 'ghost') return undefined
        const challenge = this.runtime.raceSession.creatorGhostChallenge?.(track, setup, true)
        return challenge ? () => this.ports.openTrackShare(track, challenge) : undefined
      })(),
      ranked: state.rankedRun,
      submitRanked: () => this.controller.dispatch({ type: 'submit-ranked-race' }),
      challengeFriend: this.completedFriendChallenge(state),
      changeTrack: () => this.controller.dispatch({ type: 'open-track-library', purpose: 'race' }),
      edit: () => this.controller.dispatch({ type: 'open-editor' }),
      home: () => this.controller.dispatch({ type: 'go-home' }),
      garage: !state.rankedRun && !state.cup && garageRematchAvailable(this.runtime.raceSession.snapshot())
        ? () => this.controller.dispatch({ type: 'open-garage', returnTo: 'results' }) : undefined,
    }, state.cup ? { cup: state.cup, next: () => this.finishCup(state) } : undefined, state.newTimeMedal, state.preferences.displayName)
    const standings = modal.querySelector<HTMLElement>('[data-results-standings]')
    if (standings && result.rivalsFinishing) {
      let previous = result
      this.ports.setCleanup(this.runtime.raceSession.subscribe(({ result: next }) => {
        if (!next || next === previous) return
        previous = next
        updateStandings(standings, next.standings, next.rivalsFinishing, state.preferences.displayName)
      }))
    }
    return state.cup && state.cup.index === cupRoundCount(state.cup) - 1 ? this.decorateCupFinish(modal, state) : modal
  }
}
