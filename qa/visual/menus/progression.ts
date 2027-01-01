import type { AppSnapshot } from '@/application/appState'
import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import { MasteryRecommendations } from '@/application/progression/masteryRecommendations'
import { advanceCup, type CupMenuView, createCup, cupTrackIds, recordCupResult } from '@/application/race/circuitCup'
import type { CupPracticeDraft } from '@/application/race/cupPracticeTransport'
import { courseIdentity } from '@/application/race/raceRecords'
import type { RaceStanding } from '@/application/race/raceSessionTypes'
import { CAR_IDS } from '@/domain/model'
import type { ForgeProgress } from '@/domain/progression/forgePass'
import { advanceQuests, claimQuestReward, newQuestLedger, periodIds, type QuestPeriod } from '@/domain/progression/quests'
import { RACER_CARD_FEATURES } from '@/domain/progression/racerCards'
import { winterSeason } from '@/domain/progression/seasonDefinition'
import { CUP_RANKING, type CupBoardEntry, type CupLeaderboard, weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { aggregateChampionship, type ChampionshipCup, type ChampionshipStandings } from '@/domain/race/seasonChampionship'
import { CUP_SNAPSHOT_VERSION, TUNED_CUP_SCORING } from '@/domain/race/weeklyCupConfiguration'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { attachWeeklyCupHeroRank, createCupLeaderboardPanel } from '@/ui/components/cupLeaderboardPanel'
import { createRacerReveal } from '@/ui/components/racerReveal'
import { createSeasonChampionshipPanel } from '@/ui/components/seasonChampionshipPanel'
import { createCareerModal } from '@/ui/modals/careerModal'
import { createCupModal, type CupMenuActions } from '@/ui/modals/cupModal'
import { createCupPracticeEntry, createCupPracticePicker, createCupPracticeResults } from '@/ui/modals/cupPracticeModal'
import { createForgePassModal } from '@/ui/modals/forgePassModal'
import { createPromotionModal, seasonPromotion } from '@/ui/modals/promotion'
import { createQuestsModal } from '@/ui/modals/questsModal'
import { createCupFinalModal } from '@/ui/modals/resultsModal'
import { menuCloud, unavailable } from './cloudFixture'
import { activate, previewTime as now, menuState, noop, onDispose } from './fixtures'

const geometry = new TrackGeometryService()
const sample = {
  rounds: 3, paintRoll: 0.48, masteredGhosts: 2, claimedLevelCount: 3, revisionLength: 64,
  finish: 44.381, roundGap: 1.31, carGap: 0.84, weekDays: 7,
}
const playerName = 'Avery'
const previewAccount: CloudAccount = { userId: 'menu-preview', accountKind: 'registered', progress: null }
const week = weeklyCupId(now)
const firstPassDay = periodIds(winterSeason.startsAt).daily
const weeklySnapshot = weeklyCup(week)
const weeklyCourses = weeklySnapshot.trackIds.map(id => {
  const course = OFFICIAL_COURSES.find(({ track }) => track.id === id)
  if (!course) throw new Error(`Missing bundled course for the Weekly Cup preview: ${id}`)
  return course.track
})
const forgeProgress: ForgeProgress = {
  seasonId: winterSeason.id,
  days: [...Array.from({ length: 5 }, (_, index) => firstPassDay + index), periodIds(now).daily],
  spins: [{ seasonId: winterSeason.id, day: 1, lane: 'founder', color: 'gold' }],
}

function questLedger() {
  let ledger = newQuestLedger(now)
  for (const { track } of OFFICIAL_COURSES.slice(0, sample.rounds)) {
    ledger = advanceQuests(ledger, now, { kind: 'build', trackId: track.id })
  }
  ledger = advanceQuests(ledger, now, { kind: 'race', activities: ['finish', 'win', 'ghost'] })
  ledger = advanceQuests(ledger, now, { kind: 'race', activities: ['finish'] })
  ledger = advanceQuests(ledger, now, { kind: 'arcade', evidence: { kind: 'precision-jump', medal: true } })
  ledger = advanceQuests(ledger, now, { kind: 'drift', car: 'green', improved: true,
    evidence: { skill: true, clean: true, hunterPoints: 2 } })
  return claimQuestReward(ledger, now, { period: 'daily', periodId: ledger.daily.id, reward: 'build' }, () => sample.paintRoll)
}

function quests(selected: QuestPeriod) {
  return createQuestsModal({
    ledger: questLedger(), error: null, source: 'cloud', accountKind: 'registered',
    featuredPaintCar: weeklySnapshot.car, forgePass: forgeProgress,
  }, noop, noop, { now, selected, claimAll: noop })
}

function career(tab: 'rewards' | 'mastery') {
  const mastery = Object.fromEntries(OFFICIAL_COURSES.slice(0, CAR_IDS.length).map(({ track }, index) => [
    courseIdentity(track), { winningCars: CAR_IDS.slice(0, CAR_IDS.length - index), hardWin: true, cleanFinish: true, beatPersonalGhost: index < sample.masteredGhosts },
  ]))
  const claimedLevels = Array.from({ length: sample.claimedLevelCount }, (_, index) => index + 1)
  const progress = { totalXp: 6420, claimedLevels, mastery }
  const state = menuState()
  const overview = tab === 'mastery' ? new MasteryRecommendations(geometry, () => []).project(progress, state.tracks, state.preferences) : undefined
  return createCareerModal({ owner: previewAccount.userId, progress, readOnly: false, error: null }, overview, tab,
    { close: noop, select: noop, claim: noop, race: noop })
}

function forgePass(initialView: 'pass' | 'wheel') {
  return createForgePassModal({
    daily: questLedger().daily, featured: weeklySnapshot.car, progress: forgeProgress, now, initialView,
    close: noop, quests: noop, spin: unavailable,
  })
}

const cupActions: CupMenuActions = {
  close: noop, navigate: noop, difficulty: noop, addTrack: noop, loadCurated: noop, loadClassic: noop,
  removeTrack: noop, moveTrack: noop, start: noop, startWeekly: noop, trainRound: noop,
  garage: noop, showGhost: noop, resume: noop, hostNearby: noop,
}

function cupState(view?: CupMenuView): AppSnapshot {
  const state = menuState()
  return {
    ...state,
    overlay: { type: 'cup', ...(view ? { view } : {}) },
    cupProgress: { checkpoint: null, bestPlacement: 2, lineup: state.tracks.slice(0, sample.rounds).map(track => track.id) },
    weeklyCupMenu: {
      week, status: 'ready', courses: weeklyCourses, rank: 3,
      configuration: {
        schemaVersion: CUP_SNAPSHOT_VERSION, revision: 'a'.repeat(sample.revisionLength), source: 'published',
        displayTitle: 'Frostline Cup',
        snapshot: { ...weeklySnapshot, scoring: TUNED_CUP_SCORING, roundSettings: [
          { laps: 2, lighting: 'day', weather: 'clear' },
          { laps: 1, lighting: 'night', weather: 'snowstorm' },
          { laps: 3, lighting: 'day', weather: 'thunderstorm' },
        ] },
      },
    },
  }
}

const cupEntries: readonly CupBoardEntry[] = [
  { name: 'Mika', car: weeklySnapshot.car, points: 30, timeMs: 129153, mine: false, avatar: { car: 'red', rarity: 'Legendary' } },
  { name: 'Noor', car: weeklySnapshot.car, points: 30, timeMs: 130232, mine: false, avatar: { car: 'blue', rarity: 'Rare' } },
  { name: playerName, car: weeklySnapshot.car, points: 30, timeMs: 132784, mine: true, avatar: { car: 'green', rarity: 'Super Rare' } },
  { name: 'Sam', car: weeklySnapshot.car, points: 30, timeMs: 134608, mine: false },
]
const cupLeaderboard: CupLeaderboard = {
  ranking: CUP_RANKING, entries: cupEntries, personalBest: cupEntries.find(entry => entry.mine) ?? null, personalRank: 3, totalPlayers: 48,
}

function championshipStandings(): ChampionshipStandings {
  const [firstWeek] = winterSeason.weeks
  if (firstWeek === undefined) throw new Error('Missing opening Cup for the Championship preview')
  const cups = winterSeason.weeks.map((week, index): ChampionshipCup => {
    if (index === 0) return { week, title: 'Red Fury', status: 'settled' }
    if (index === 1) return { week, title: 'Frostline Cup', status: 'open', endsAt: weeklyCup(week).endsAt }
    return { week, status: 'scheduled' }
  })
  const entries = aggregateChampionship(cupEntries.map(({ name }, index) => ({ racer: name, week: firstWeek, place: index + 1 })), winterSeason)
    .map(({ racer, ...score }) => ({ ...score, name: racer, mine: racer === playerName }))
  return { seasonId: winterSeason.id, final: false, cups, entries, mine: entries.find(entry => entry.mine) ?? null }
}

const cupCloud: CloudProgressPort = {
  ...menuCloud(previewAccount),
  cupLeaderboard: async () => cupLeaderboard,
  seasonChampionship: async () => championshipStandings(),
}

function cupMenu(view: CupMenuView, prepare = false) {
  const initial = cupState(view)
  const state: AppSnapshot = prepare ? { ...initial, overlay: { type: 'cup', view: 'weekly', preparation: {
    week, revision: 'a'.repeat(sample.revisionLength), attemptId: null, owner: previewAccount.userId, epoch: undefined,
    rival: { kind: 'leader' }, rivalName: 'World leader',
  } } } : initial
  return createCupModal(state, { ...cupActions, readVerified: async () => null }, geometry, { account: previewAccount })
}

function cupHub() {
  const state = cupState()
  const modal = createCupModal(state, cupActions, geometry, { account: previewAccount })
  modal.querySelector('.modal-body')?.append(createCupPracticeEntry(noop))
  return onDispose(modal, attachWeeklyCupHeroRank(modal, cupCloud, state.weeklyCupMenu))
}

function championship() {
  const modal = cupMenu('championship')
  const panel = createSeasonChampionshipPanel(cupCloud)
  modal.querySelector('.modal-body')?.append(panel.element)
  return onDispose(modal, panel.cleanup)
}

function leaderboard() {
  const modal = cupMenu('leaderboard')
  const panel = createCupLeaderboardPanel(cupCloud)
  modal.querySelector('.modal-body')?.append(panel.element)
  return onDispose(modal, panel.cleanup)
}

function cupRacerCards() {
  const modal = createCupModal(cupState('weekly'), cupActions, geometry, { account: previewAccount })
  activate(modal, 'cup-rules')
  return activate(modal, 'cup-racer-cards')
}

function cupPractice() {
  const items: readonly CupPracticeDraft[] = [
    { id: 'b'.repeat(sample.revisionLength), title: 'Frostline Cup', date: '2026-12-28', car: weeklySnapshot.car, rounds: 3 },
    { id: 'c'.repeat(sample.revisionLength), title: 'Harbor Night Sprint', date: '2027-01-04', car: 'red', rounds: 2 },
  ]
  const picker = createCupPracticePicker(menuState(), { close: noop, list: async () => ({ items }), start: noop, current: () => true })
  return onDispose(picker.element, picker.cleanup)
}

function cupRoundResult(competitive: boolean) {
  const practice: NonNullable<AppSnapshot['cupPractice']> = {
    title: 'Frostline Cup', round: 2, totalRounds: 3, status: 'ready',
    ...(competitive ? { competitive: true, remainingRestarts: 3 } : {}),
  }
  const track = weeklyCourses[practice.round - 1]
  if (!track) throw new Error(`Missing course for preview round ${practice.round}`)
  return createCupPracticeResults({ cupPractice: practice, notice: null }, { trackName: track.name, playerTime: 47.726 },
    { next: noop, retry: noop, exit: noop })
}

function cupResults() {
  const state = cupState('custom')
  let cup = createCup('blue', 'normal', state.cupProgress?.lineup)
  for (const [round] of cupTrackIds(cup).entries()) {
    const standings = CAR_IDS.map((car, index): RaceStanding => ({
      id: index === 0 ? 'player' : car, car, player: index === 0, place: index + 1, finishTime: sample.finish + round * sample.roundGap + index * sample.carGap, lap: 2,
    }))
    cup = advanceCup(recordCupResult(cup, standings, now))
  }
  return createCupFinalModal(cup, noop, playerName)
}

function racerReward() {
  const previous = weeklyCup(week - sample.weekDays)
  return createRacerReveal(previous.car, noop, {
    week: previous.week, car: previous.car, ...RACER_CARD_FEATURES.Legendary.preview, revealed: true,
  }, { fullscreen: true, preview: true })
}

export const progressionMenus = {
  'quests-daily': () => quests('daily'),
  'quests-weekly': () => quests('weekly'),
  'quests-paint-collection': () => activate(quests('daily'), 'quest-paint-collection'),
  'career-rewards': () => career('rewards'),
  'career-mastery': () => career('mastery'),
  'forge-pass': () => forgePass('pass'),
  'forge-wheel': () => forgePass('wheel'),
  'season-promotion': () => createPromotionModal(seasonPromotion(winterSeason), { hidden: false, eligible: true, save: noop }, now, noop, noop),
  'cup-hub': cupHub,
  'cup-weekly': () => cupMenu('weekly'),
  'cup-prepare': () => cupMenu('weekly', true),
  'cup-weekly-rules': () => activate(cupMenu('weekly'), 'cup-rules'),
  'cup-championship': championship,
  'cup-leaderboard': leaderboard,
  'cup-classic': () => cupMenu('classic'),
  'cup-curated': () => cupMenu('curated'),
  'cup-custom': () => cupMenu('custom'),
  'cup-nearby': () => cupMenu('nearby'),
  'cup-practice': cupPractice,
  'cup-results': cupResults,
  'cup-round-result': () => cupRoundResult(true),
  'cup-practice-result': () => cupRoundResult(false),
  'cup-racer-cards': cupRacerCards,
  'cup-racer-reward': racerReward,
} satisfies Record<string, () => HTMLElement>
