import type { AppSnapshot } from '@/application/appState'
import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import { profileAvatarContext } from '@/application/progression/profileAvatarContext'
import { playerSeasonPasses, preferredSeasonPass, pendingSeasonSpins } from '@/application/progression/playerSeasonPasses'
import { cupDisplayName, cupRoundCount, cupTrackIds, unfinishedCup } from '@/application/race/circuitCup'
import { claimableDriverLevels } from '@/domain/progression/driverXp'
import { forgeLevel } from '@/domain/progression/forgePass'
import { selectProfileAvatar } from '@/domain/progression/profileAvatars'
import { pendingQuestRewards } from '@/domain/progression/quests'
import { homeRacerRigSource } from '@/presentation/homeRacerRig'
import { equippedRacerRank, homeRacerId, menuRacer } from '@/presentation/racerArtwork'
import { showForgeShortcut } from '../forgePassPresenter'
import { homeCupTheme } from './homeCupEvent'

function backgroundOptions(state: AppSnapshot, allowed: boolean) {
  const quests = state.quests
  if (!allowed || !quests || quests.readOnly || quests.unavailable || !quests.backgroundAwards?.length) return undefined
  return { awards: quests.backgroundAwards, selected: quests.selectedBackgroundId }
}

function artworkPresentation(state: AppSnapshot, guest: boolean, canSelectBackground: boolean) {
  const { quests, preferences } = state
  const racer = guest ? undefined : menuRacer(quests)
  return {
    racer,
    rank: racer && equippedRacerRank(racer.car, quests),
    dialogue: racer && homeRacerId(quests, racer.car),
    rig: racer && homeRacerRigSource(quests),
    placement: racer && preferences.avatarPlacements?.home,
    background: state.selectedSeasonBackground,
    backgroundOptions: backgroundOptions(state, canSelectBackground),
  }
}

function careerPresentation(state: AppSnapshot) {
  const progress = state.career?.progress
  return progress && { totalXp: progress.totalXp, pending: claimableDriverLevels(progress).length }
}

function passPresentation(state: AppSnapshot, cloud: CloudProgressPort | undefined, now: number) {
  if (!showForgeShortcut(state, cloud)) return undefined
  const passes = playerSeasonPasses(state.quests, now)
  const preferred = preferredSeasonPass(passes, now)
  return { season: preferred?.season, level: forgeLevel(preferred?.progress), pending: passes.reduce((sum, pass) => sum + pendingSeasonSpins(pass), 0) }
}

function cupPresentation(state: AppSnapshot, now: number) {
  const checkpoint = unfinishedCup(state.cupProgress?.checkpoint)
  return checkpoint
    ? { name: cupDisplayName(cupTrackIds(checkpoint), checkpoint.weeklyId), completed: checkpoint.rounds.length, total: cupRoundCount(checkpoint) }
    : homeCupTheme(state, now)
}

function accountPresentation(account: CloudAccount | undefined, epoch: number | undefined) {
  return account && { owner: account.userId, epoch, kind: account.accountKind,
    inbox: account.inboxAllowed, friends: account.friendsAllowed, rehearsal: account.rehearsal }
}

/** Only serialize the small Home presentation, never the track library, inventory
 * ledger, race records or weekly course/rank downloads. The rematch geometry is
 * compared by its immutable track reference separately. */
export function homePresentation(
  state: AppSnapshot,
  cloud: CloudProgressPort | undefined,
  options: { readonly availableUpdate: boolean; readonly canSelectBackground: boolean },
) {
  const account = cloud?.snapshot()
  const guest = account?.accountKind === 'guest'
  const now = Date.now()
  const { preferences, quests } = state
  return {
    key: JSON.stringify({
      account: accountPresentation(account, cloud?.accountEpoch?.()),
      graphics: preferences.graphicsQuality,
      update: options.availableUpdate,
      name: preferences.displayName,
      avatar: guest ? undefined : selectProfileAvatar(profileAvatarContext(state)),
      artwork: artworkPresentation(state, guest, options.canSelectBackground),
      career: careerPresentation(state),
      pass: passPresentation(state, cloud, now),
      questRewards: quests && pendingQuestRewards(quests.ledger),
      newCards: quests?.racerCards?.some(card => !card.revealed),
      cup: cupPresentation(state, now),
      rematch: { id: state.raceAgainTrackId, name: state.raceAgainTrackName, drift: state.driftAvailable },
    }),
    track: state.raceAgainTrackId && state.tracks.find(track => track.id === state.raceAgainTrackId),
  }
}
