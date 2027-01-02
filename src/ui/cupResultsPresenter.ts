import { driftResult } from '@/application/race/driftResult'
import { driftFinish } from '@/ui/modals/driftResult'
import { titleArtworkByCar } from '@/presentation/titleArtwork'
import type { CupBoard } from '@/domain/race/cupLeaderboard'
import { decodeOfficialAttempt } from '@/application/race/officialCupTransport'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { ghostRaceOutcome } from '@/application/race/ghostRaceOutcome'
import { reactionGarageActions } from '@/ui/components/reactionGarageActions'
import { MasteryResultPresenter, trackMastery } from '@/ui/components/masteryStars'
import { InboxGhostReply } from '@/ui/components/ghostChallengeReply'
import { beatsGhost } from '@/domain/track/creatorGhostChallenge'
import { hasAcceptedCommunityPolicy } from '@/application/progression/communityConsent'
import { COMMUNITY_POLICY } from '@/domain/community/publicContentPolicy'
import { partyResults } from './party/partyMenu'
import { createNearbyRaceResults } from '@/ui/modals/nearbyRaceModal'
import { formatRaceTime } from '@/ui/format'
import type { AppSnapshot } from '@/application/appState'
import type { RaceResult, RaceSessionSnapshot } from '@/application/race/raceSession'
import { raceShopAppearances } from '@/application/race/raceShopAppearance'
import { createCupPracticeEntry, createCupPracticePicker, createCupPracticeResults } from '@/ui/modals/cupPracticeModal'
import { createSeasonChampionshipPanel } from '@/ui/components/seasonChampionshipPanel'
import { createCupModal, nextCupPresentationBoundary, type CupMenuActions } from '@/ui/modals/cupModal'
import { attachWeeklyCupHeroRank, createCupLeaderboardPanel } from '@/ui/components/cupLeaderboardPanel'
import { completedCupSubmission, cupRoundCount, cupPublicationKey, cupPublicationOwner, cupPublicationOpen, pendingCupPublications, type CircuitCup } from '@/application/race/circuitCup'
import { button, createUiSurface, element } from '@/ui/dom'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { allowsSectorPractice, carSwapAvailable, garageRematchAvailable, personalRematch } from '@/application/race/raceSetup'
import { createResultsModal, createCupFinalModal, createSectorResult } from '@/ui/modals/resultsModal'
import { updateStandings } from '@/ui/components/scoreboard'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { CarId, Track, CreatorGhostChallenge } from '@/domain/model'
import type { UiControllerPort, UiRuntime } from './uiHostPorts'

interface CupResultsPorts {
  getCleanup(): (() => void) | undefined
  setCleanup(cleanup: () => void): void
  isMounted(): boolean
  rerender(state: AppSnapshot): void
  openTrackShare(track: Track, challenge: CreatorGhostChallenge): void
  downloadNearbyDiagnostics(nearby: NearbyRace, includeRacePerformance: boolean): Promise<boolean>
  exportRaceDiagnostics(): Promise<void>
  showNotice?(message: string): void
}

function updateCupFinishButton(finish: HTMLButtonElement | null, publishing: AppSnapshot['cupPublishing'], archived: boolean, wrongAccount: boolean, expired: boolean): void {
  if (finish) {
    finish.disabled = Boolean(publishing || (archived && (wrongAccount || expired)))
    if (publishing) finish.textContent = 'Publishing…'
  }
}

function cupFinishStatus(state: AppSnapshot, archived: boolean, expired: boolean, wrongAccount: boolean, hasFinish: boolean): string {
  if (state.cupPublishing) return 'Saving your result online…'
  if (archived && state.cupProgress?.lastCompletedPublished) return 'Published · Your best was saved online.'
  if (expired) return 'Weekly Cup closed · Result remains saved locally.'
  if (wrongAccount) return 'Connect the original account to publish your result.'
  if (!archived) return 'Finish Cup saves your result. Choose whether to publish your name, score, time and any race replay.'
  return state.notice ?? (hasFinish ? 'Saved locally · Retry to enter the online leaderboard.' : 'Saved locally.')
}

const boardNames: Record<CupBoard, string> = {
  'weekly-v2': 'Weekly World Cup', 'classic-v2': 'Classic Cup', 'curated-v2': 'Curated Cup',
  'weekly-v1': 'Legacy AI Weekly Cup', 'classic-v1': 'Legacy AI Classic Cup', 'curated-v1': 'Legacy AI Curated Cup',
}

function pendingCupLabel(run: NonNullable<ReturnType<typeof completedCupSubmission>>, expired: boolean, wrongAccount: boolean): string {
  const name = boardNames[run.board]
  const time = run.rounds.reduce((sum, round) => sum + round.timeMs, 0)
  return `${name + (run.board.endsWith('-v1') ? ` · ${run.difficulty}` : '')} · ${formatRaceTime(time / 1000)}${expired ? ' · Closed' : wrongAccount ? ' · Original account required' : ''}`
}

/** Only the frozen personal-ghost race can motivate the personal mastery objective. */
function personalGhostGap({ ghostOrigin, setup, result }: ReturnType<UiRuntime['raceSession']['snapshot']>): number | undefined {
  if (ghostOrigin !== 'personal' || setup?.mode !== 'ghost' ||
      !result || ghostRaceOutcome(result) !== 'lost' || result.ghostTime === undefined ||
      result.playerTime === null || !Number.isFinite(result.ghostTime) || !Number.isFinite(result.playerTime)) return undefined
  const gap = result.playerTime - result.ghostTime
  return gap > 0 ? gap : undefined
}

/** Owns Cup publication and race results presentation; the host retains overlay lifecycle. */
export class CupResultsPresenter {
  readonly inboxReply = new InboxGhostReply()
  private readonly masteryResults = new MasteryResultPresenter()
  constructor(
    private readonly controller: Pick<UiControllerPort, 'snapshot' | 'dispatch'>,
    private readonly runtime: Pick<UiRuntime, 'cloudProgress' | 'nearby' | 'geometry' | 'cloudSyncInfo' | 'raceSession' | 'feedback'>,
    private readonly ports: CupResultsPorts,
  ) {}

  private attachCupLeaderboard(modal: HTMLElement): HTMLElement {
    const panel = createCupLeaderboardPanel(this.runtime.cloudProgress)
    modal.querySelector('.modal-body')?.append(panel.element)
    const previous = this.ports.getCleanup()
    this.ports.setCleanup(() => { panel.cleanup(); previous?.() })
    return modal
  }

  private publishCompletedCup(index?: number): void {
    if (hasAcceptedCommunityPolicy(this.runtime.cloudProgress) || window.confirm(`Publish this Cup result and accept the community rules?\n\n${COMMUNITY_POLICY}`))
      this.controller.dispatch({ type: 'cup-publish-completed', ...(index === undefined ? {} : { index }) })
  }

  private finishCup(state: AppSnapshot): void {
    const cloud = this.runtime.cloudProgress
    const cup = state.cup
    const owner = cloud?.snapshot()?.userId
    const canPublish = cup && completedCupSubmission(cup) && cupPublicationOpen(cup) &&
      cup.index === cupRoundCount(cup) - 1 && owner && cloud?.publishCupResult && !cloud.requiresReconnect?.() &&
      (!cupPublicationOwner(cup) || cupPublicationOwner(cup) === owner)
    const prompt = hasAcceptedCommunityPolicy(cloud) ? 'Publish this Cup result? Cancel to finish without posting.' :
      `Publish this Cup result and accept the community rules? Cancel to finish without posting.\n\n${COMMUNITY_POLICY}`
    const localOnly = canPublish && !window.confirm(prompt)
    this.controller.dispatch({ type: 'next-cup-race', ...(localOnly ? { localOnly: true } : {}) })
  }

  private decorateCupFinish(modal: HTMLElement, state: AppSnapshot, archived = false): HTMLElement {
    const cup = archived ? state.cupProgress?.lastCompleted : state.cup
    const run = cup ? completedCupSubmission(cup) : undefined
    const owner = cup && cupPublicationOwner(cup)
    const wrongAccount = Boolean(owner && this.runtime.cloudProgress?.snapshot()?.userId !== owner)
    const expired = Boolean(cup && run && !cupPublicationOpen(cup))
    const finish = modal.querySelector<HTMLButtonElement>('[data-action="next-cup-race"]')
    updateCupFinishButton(finish, state.cupPublishing, archived, wrongAccount, expired)
    if (run) {
      const status = element('p', 'cup-final-note')
      status.setAttribute('role', 'status')
      status.textContent = cupFinishStatus(state, archived, expired, wrongAccount, Boolean(finish))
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
    list.append(element('h3', 'cup-lineup-heading', `Saved results · ${pending.length}`))
    const cloud = this.runtime.cloudProgress
    const owner = cloud?.snapshot()?.userId
    const rememberedOwner = owner ?? cloud?.rememberedUserId?.()
    for (const [index, cup] of pending.entries()) {
      const row = this.pendingCupRow(cup, index, state, owner, rememberedOwner)
      if (row) list.append(row)
    }
    body?.append(list)
  }
  private pendingCupRow(cup: CircuitCup, index: number, state: AppSnapshot, owner: string | undefined, rememberedOwner: string | null | undefined): HTMLElement | undefined {
    const cloud = this.runtime.cloudProgress
    const run = completedCupSubmission(cup)
    if (!run) return undefined
    const row = element('div', 'cup-track-row')
    const expired = !cupPublicationOpen(cup)
    const bound = cupPublicationOwner(cup)
    const wrongAccount = Boolean(bound && bound !== owner)
    const label = element('span', 'cup-track-name', pendingCupLabel(run, expired, wrongAccount))
    const retry = button('Retry', `cup-pending-retry-${index}`, () => this.publishCompletedCup(index), 'button')
    retry.disabled = Boolean(state.cupPublishing || expired || !owner || cloud?.requiresReconnect?.() || wrongAccount)
    const discard = button('Discard', `cup-pending-discard-${index}`, () => {
      if (window.confirm('Remove this pending online result? Your local championship and earned rewards are unaffected.')) this.controller.dispatch({ type: 'cup-discard-publication', index })
    }, 'button')
    discard.disabled = Boolean(state.cupPublishing || (!expired && bound && bound !== rememberedOwner))
    const actions = element('div', 'cup-track-actions')
    // The latest result already has its own primary retry in the footer.
    if (!state.cupProgress?.lastCompleted || cupPublicationKey(cup) !== cupPublicationKey(state.cupProgress.lastCompleted)) actions.append(retry)
    actions.append(discard)
    row.append(label, actions)
    return row
  }

  renderCupOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'cup' }>, close: () => void): HTMLElement | undefined {
    if (overlay.view === 'practice') return this.renderPracticePicker(state, close)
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
      garage: choice => this.controller.dispatch({ type: 'open-garage', returnTo: 'cup', ...(choice ? { choice } : {}) }),
      showGhost: showGhost => this.controller.dispatch({ type: 'set-ghost-visibility', showGhost }),
      addTrack: () => this.controller.dispatch({ type: 'cup-add-track' }),
      loadCurated: () => this.controller.dispatch({ type: 'cup-load-curated' }),
      loadClassic: () => this.controller.dispatch({ type: 'cup-load-classic' }),
      removeTrack: (index) => this.controller.dispatch({ type: 'cup-remove-track', index }),
      moveTrack: (index, direction) => this.controller.dispatch({ type: 'cup-move-track', index, direction }),
      start: () => this.controller.dispatch({ type: 'start-cup' }),
      racerCards: () => this.controller.dispatch({ type: 'open-racer-cards' }),
      ...this.weeklyCupActions(state),
      resume: () => this.controller.dispatch({ type: 'resume-cup' }),
      ...(this.runtime.nearby ? { hostNearby: () => this.controller.dispatch({ type: 'host-nearby-cup' }) } : {}),
    }, this.runtime.geometry, { account: this.runtime.cloudProgress?.snapshot() ?? null,
      rememberedOwner: this.runtime.cloudProgress?.rememberedUserId?.() ?? undefined,
      reconnectRequired: this.runtime.cloudProgress?.requiresReconnect?.(),
      integrity: this.runtime.cloudSyncInfo?.().rewardIntegrity })
    this.appendPracticeEntry(modal, state, overlay)
    if (overlay.view === 'completed') this.appendPendingCupResults(modal, state)
    if (overlay.view === 'leaderboard') return this.attachCupLeaderboard(modal)
    if (overlay.view === 'championship') {
      const panel = createSeasonChampionshipPanel(this.runtime.cloudProgress)
      modal.querySelector('.modal-body')?.append(panel.element)
      this.ports.setCleanup(panel.cleanup)
      return modal
    }
    if (modal.dataset.cupView === 'hub' || modal.dataset.cupView === 'weekly') {
      this.ports.setCleanup(this.attachCupClock(modal))
    }
    return modal
  }
  private weeklyCupActions(state: AppSnapshot): Pick<CupMenuActions,
    'accountEpoch' | 'reviewWeekly' | 'startWeekly' | 'trainRound' | 'readVerified' | 'restartVerified' | 'abandonVerified' | 'pinnedRival' | 'listRivalFriends'> {
    const cloud = this.runtime.cloudProgress
    const owner = cloud?.snapshot()?.userId
    const epoch = cloud?.accountEpoch?.()
    const current = () => cloud?.snapshot()?.userId === owner && cloud?.accountEpoch?.() === epoch
    const listFriends = cloud?.friends?.bind(cloud)
    return {
      accountEpoch: epoch,
      reviewWeekly: review => {
        if (current()) this.controller.dispatch({ type: 'review-verified-cup', ...review })
      },
      startWeekly: (week, rival) => {
        if (current()) this.controller.dispatch({ type: 'prepare-weekly-cup', week, ...(rival ? { rival } : {}) })
      },
      trainRound: (week, revision, roundIndex, rival) => {
        if (current()) this.controller.dispatch({ type: 'train-cup-round', week, revision, roundIndex, ...(rival ? { rival } : {}) })
      },
      pinnedRival: state.verifiedCupRival?.epoch === epoch ? state.verifiedCupRival : undefined,
      readVerified: configuration => cloud?.snapshot()?.accountKind === 'guest'
        ? Promise.resolve(null) : this.readVerifiedAttempt(configuration),
      restartVerified: (week, attemptId, rival) => {
        if (current()) this.controller.dispatch({ type: 'restart-verified-cup', week, attemptId, ...(rival ? { rival } : {}) })
      },
      ...(owner && listFriends ? { listRivalFriends: async () => {
        if (!current()) throw new Error('Cup account changed.')
        const friends = await listFriends()
        if (!current()) throw new Error('Cup account changed.')
        return friends
      } } : {}),
      abandonVerified: (week, attemptId) => this.controller.dispatch({ type: 'abandon-verified-cup', week, attemptId }),
    }
  }
  private async readVerifiedAttempt(configuration: WeeklyCupConfiguration) {
    const cloud = this.runtime.cloudProgress
    const owner = cloud?.snapshot()?.userId
    const epoch = cloud?.accountEpoch?.()
    if (!owner || !cloud?.officialCupAttempt) throw new Error('Sign in to race the verified Cup.')
    const response = await cloud.officialCupAttempt({ protocol: 1, action: 'read', week: configuration.snapshot.week,
      revision: configuration.revision })
    if (cloud.snapshot()?.userId !== owner || cloud.accountEpoch?.() !== epoch)
      throw new Error('Verified Cup account changed.')
    return decodeOfficialAttempt(response, configuration)
  }
  private appendPracticeEntry(modal: HTMLElement, state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'cup' }>): void {
    if (!overlay.view && !overlay.returnTo && state.cupPracticeAllowed && this.runtime.cloudProgress?.cupPractice)
      modal.querySelector('.modal-body')?.append(createCupPracticeEntry(() => this.controller.dispatch({ type: 'cup-navigate', view: 'practice' })))
  }
  private renderPracticePicker(state: AppSnapshot, close: () => void): HTMLElement | undefined {
    const cloud = this.runtime.cloudProgress
    const owner = cloud?.snapshot()?.userId
    const epoch = cloud?.accountEpoch?.()
    if (!state.cupPracticeAllowed || !owner || !cloud?.cupPractice) return undefined
    const request = cloud.cupPractice.bind(cloud)
    const picker = createCupPracticePicker(state, {
      close,
      current: () => cloud.snapshot()?.userId === owner && cloud.snapshot()?.cupPracticeAllowed === true && cloud.accountEpoch?.() === epoch,
      list: signal => request({ action: 'list' }, signal),
      start: (draftId, certify) => this.controller.dispatch({ type: 'start-cup-practice', draftId, ...(certify ? { certify } : {}) }),
    })
    this.ports.setCleanup(picker.cleanup)
    return picker.element
  }
  private attachCupClock(modal: HTMLElement): () => void {
    const now = Date.now()
    const menu = this.controller.snapshot().weeklyCupMenu
    const rankCleanup = attachWeeklyCupHeroRank(modal, this.runtime.cloudProgress, menu)
    const configuration = menu?.status === 'ready' ? menu.configuration : undefined
    const boundary = nextCupPresentationBoundary(now, configuration)
    const timer = boundary === undefined ? undefined : setTimeout(() => {
      if (this.ports.isMounted() && modal.isConnected) {
        this.controller.dispatch({ type: 'cup-refresh-weekly' })
        if (modal.isConnected) this.ports.rerender(this.controller.snapshot())
      }
    }, Math.max(0, boundary - now))
    const poll = this.runtime.cloudProgress?.currentWeeklyCupConfiguration ? setInterval(() => {
      if (this.ports.isMounted() && modal.isConnected && this.runtime.cloudProgress?.snapshot()?.userId)
        this.controller.dispatch({ type: 'cup-refresh-weekly' })
    }, 60_000) : undefined
    return () => { clearTimeout(timer); clearInterval(poll); rankCleanup?.() }
  }
  renderCupFinalOverlay(state: AppSnapshot): HTMLElement | undefined {
    return state.cup ? this.decorateCupFinish(createCupFinalModal(state.cup, () => this.finishCup(state), state.preferences.displayName), state) : undefined
  }
  private completedFriendChallenge(state: AppSnapshot): (() => void) | undefined {
    const { track, setup, result, ghostOrigin } = this.runtime.raceSession.snapshot()
    if (state.cup || !track || !setup || !result || result.outcome !== 'finished' ||
        result.practiceOnly || setup.mode === 'nearby' || setup.mode === 'boost-practice' ||
        isSeededTrack(track) || (track.origin === 'imported' && !track.signedSource)) return undefined
    // Existing creator-ghost replies retain their dedicated Send back my time action.
    if (setup.mode === 'ghost' && (ghostOrigin === 'creator' || ghostOrigin === 'friend')) return undefined
    const challenge = this.runtime.raceSession.creatorGhostChallenge?.(track, setup, true)
    return challenge ? () => this.ports.openTrackShare(track, challenge) : undefined
  }

  renderResultsOverlay(state: AppSnapshot): HTMLElement | undefined {
    const snapshot = this.runtime.raceSession.snapshot()
    const { result, setup } = snapshot
    if (!result) return undefined
    const screen = this.buildResults(state, snapshot, result)
    if (setup) screen.style.setProperty('--session-artwork-image', `url("${titleArtworkByCar[setup.car]}")`)
    return screen
  }

  private buildResults(state: AppSnapshot, snapshot: RaceSessionSnapshot, result: RaceResult): HTMLElement {
    const { setup } = snapshot
    if (setup?.sectorPractice) return createSectorResult(result, setup.sectorPractice.gate, {
      retry: () => this.controller.dispatch({ type: 'restart-race' }),
      fullRace: () => this.controller.dispatch({ type: 'return-to-full-race' }),
      home: () => this.controller.dispatch({ type: 'go-home' }),
    })
    const drift = setup?.cupTraining ? driftResult(snapshot) : undefined
    if (setup && drift) return driftFinish({ title: `${result.trackName} · Cup training`, car: setup.car, result: drift, best: undefined }, {
      retry: () => this.controller.dispatch({ type: 'restart-race' }),
      close: () => this.controller.dispatch({ type: 'go-home' }),
    })
    if (setup?.cupTraining) return createResultsModal(result, {
      training: snapshot.telemetry,
      ...this.raceAnalysisActions(state, snapshot),
      retry: () => this.controller.dispatch({ type: 'restart-race' }),
      home: () => this.controller.dispatch({ type: 'go-home' }),
    })
    if (state.cupPractice) return createCupPracticeResults(state, result, {
      retry: () => this.controller.dispatch({ type: 'restart-race' }),
      next: () => this.controller.dispatch({ type: 'next-cup-practice' }),
      exit: () => this.controller.dispatch({ type: 'go-home' }),
    })
    if (result.mode === 'nearby' && this.runtime.nearby) return this.renderNearbyResults(snapshot, result, this.runtime.nearby)
    return this.renderSoloResultsOverlay(state, snapshot, result)
  }

  private renderNearbyResults(snapshot: RaceSessionSnapshot, result: RaceResult, nearby: Parameters<typeof partyResults>[0]) {
    const shared = {
      leave: () => this.controller.dispatch({ type: 'leave-nearby' }),
      rematch: () => this.controller.dispatch({ type: 'nearby-race-again' }),
    }
    const party = snapshot.setup?.party
    const board = party ? partyResults(nearby, party, shared) : createNearbyRaceResults(nearby, result, {
      leave: shared.leave, race: shared.rematch,
      selectTrack: () => this.controller.dispatch({ type: 'nearby-select-next-track' }),
      downloadDiagnostics: () => this.ports.downloadNearbyDiagnostics(nearby, true),
      equippedReactions: () => reactionGarageActions(this.controller, this.runtime.cloudProgress).read().equipped,
    })
    this.ports.setCleanup(board.cleanup)
    return board.element
  }

  private raceAnalysisActions(state: AppSnapshot, snapshot: RaceSessionSnapshot) {
    const practiceSector = allowsSectorPractice(state, snapshot)
      ? (gate: number) => this.controller.dispatch({ type: 'practice-sector', gate }) : undefined
    const trainingComparison = snapshot.setup?.cupTraining && state.overlay.type === 'results'
      ? state.overlay.trainingSetupComparison : undefined
    return { coaching: this.runtime.raceSession.coaching?.(), practiceSector, trainingComparison }
  }

  private renderSoloResultsOverlay(state: AppSnapshot, snapshot: RaceSessionSnapshot, result: RaceResult): HTMLElement {
    const { track, setup } = snapshot
    if (setup?.skinTrial) return createResultsModal(result, { skinTrial: true,
      retry: () => this.controller.dispatch({ type: 'restart-race' }),
      home: () => this.controller.dispatch({ type: 'go-home' }) })
    const friendChallenge = Boolean(track && setup?.mode === 'ghost' && this.inboxReply.matches(track))
    const modal = createResultsModal(result, {
      friendChallenge,
      ...this.raceAnalysisActions(state, snapshot),
      onChallengeSent: () => this.completeFriendChallenge(result),
      retry: () => this.controller.dispatch({ type: 'restart-race' }),
      exportRace: this.runtime.raceSession.diagnosticsReport ? () => { void this.ports.exportRaceDiagnostics() } : undefined,
      diagnosticsOpened: () => this.runtime.feedback.handle({ type: 'ui', emphasis: 'confirm' }),
      raceBestGhost: (() => {
        const race = personalRematch(this.runtime.raceSession.snapshot())
        return race && this.runtime.raceSession.ghostTime?.(race.track, race.setup) != null
          ? () => this.controller.dispatch({ type: 'race-best-ghost' }) : undefined
      })(),
      replyChallengeResult: (() => {
        const { track, setup } = this.runtime.raceSession.snapshot()
        if (!track || setup?.mode !== 'ghost' || result.outcome !== 'finished' ||
            result.playerTime === null || result.ghostTime === undefined || !beatsGhost(result.playerTime, result.ghostTime) ||
            !this.inboxReply.matches(track)) return undefined
        const challenge = this.runtime.raceSession.creatorGhostChallenge?.(track, setup, true)
        return challenge ? this.inboxReply.action(track, challenge, result, this.runtime.cloudProgress, () => reactionGarageActions(this.controller, this.runtime.cloudProgress).read().equipped) : undefined
      })(),
      shareChallengeResult: (() => {
        const { track, setup, ghostOrigin } = this.runtime.raceSession.snapshot()
        if (ghostOrigin !== 'creator' || track?.origin !== 'imported' || !track.creatorChallenge ||
            isSeededTrack(track) || setup?.mode !== 'ghost' || this.inboxReply.matches(track)) return undefined
        const challenge = this.runtime.raceSession.creatorGhostChallenge?.(track, setup, true)
        return challenge ? () => this.ports.openTrackShare(track, challenge) : undefined
      })(),
      ranked: state.rankedRun,
      submitRanked: () => this.controller.dispatch({ type: 'submit-ranked-race' }),
      challengeFriend: this.completedFriendChallenge(state),
      changeTrack: () => this.controller.dispatch({ type: 'open-track-library', purpose: 'race' }),
      home: () => this.controller.dispatch({ type: 'go-home' }),
      swap: this.swapAction(state),
      garage: this.garageAction(state, snapshot),
    }, state.cup ? { cup: state.cup, next: () => this.finishCup(state) } : undefined, state.newTimeMedal, state.preferences.displayName)
    this.appendMasteryResult(modal, state)
    this.watchFinishingRivals(modal, result, state.preferences.displayName)
    return state.cup && state.cup.index === cupRoundCount(state.cup) - 1 ? this.decorateCupFinish(modal, state) : modal
  }

  private watchFinishingRivals(modal: HTMLElement, result: RaceResult, displayName: string | undefined): void {
    const standings = modal.querySelector<HTMLElement>('[data-results-standings]')
    if (!standings || !result.rivalsFinishing) return
    let previous = result
    this.ports.setCleanup(this.runtime.raceSession.subscribe(({ result: next }) => {
      if (!next || next === previous) return
      previous = next
      updateStandings(standings, next.standings, next.rivalsFinishing, displayName)
    }))
  }

  private swapAction(state: AppSnapshot) {
    const race = this.runtime.raceSession.snapshot()
    if (state.rankedRun || state.cup || !race.setup || !carSwapAvailable(race)) return undefined
    return { car: race.setup.car, appearances: raceShopAppearances(state), masteredCars: trackMastery(state.career, race.track ?? null)?.winningCars,
      select: (car: CarId) => this.controller.dispatch({ type: 'swap-car-and-retry', car }) }
  }

  private garageAction(state: AppSnapshot, snapshot: RaceSessionSnapshot): (() => void) | undefined {
    if (state.rankedRun || state.cup || !garageRematchAvailable(snapshot)) return undefined
    return () => this.controller.dispatch({ type: 'open-garage', returnTo: 'results' })
  }

  private appendMasteryResult(modal: HTMLElement, state: AppSnapshot): void {
    const snapshot = this.runtime.raceSession.snapshot()
    if (!snapshot.result) return
    const receipt = state.careerRun?.kind === 'confirmed' ? state.careerRun.receipt : undefined
    const mastery = receipt && state.career && state.career.progress.totalXp >= receipt.totalXp
      ? trackMastery(state.career, snapshot.track ?? null) : undefined
    this.masteryResults.append(modal, state.careerRun, mastery, () => this.runtime.feedback.handle({ type: 'ui', emphasis: 'confirm' }))
    const gap = mastery && !mastery.beatPersonalGhost ? personalGhostGap(snapshot) : undefined
    if (gap !== undefined) modal.querySelector('.mastery-result')?.append(element('p', 'mastery-next-goal',
      `${formatRaceTime(gap)} away from beating your personal ghost`))
  }

  private completeFriendChallenge(result: NonNullable<ReturnType<UiRuntime['raceSession']['snapshot']>['result']>): void {
    // A late delivery must not navigate away from a new race or another destination.
    if (!this.ports.isMounted() || this.controller.snapshot().overlay.type !== 'results' ||
        this.runtime.raceSession.snapshot().result !== result) return
    this.controller.dispatch({ type: 'go-home' })
    this.ports.showNotice?.('Challenge sent successfully!')
  }

}
