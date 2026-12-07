// @vitest-environment node
import { expect, it } from 'vitest'
import { CAR_IDS, type CarId, type DifficultyId } from '@/domain/model'
import { OFFICIAL_CIRCUITS } from '@/domain/track/officialCircuits'
import { prepareLanePath } from '../../qa/lanes/scenarios'
import { runLaneCheck } from '../../qa/lanes/simulation'

// Cover every car on every official course at Hard pace. Exercise all three
// difficulties on a balanced pair of car specs per course instead of running
// a full course x car x difficulty matrix for a single global median.
// Reuse the Blue Normal lap for the official Arcade time-window contract.
const courses = OFFICIAL_CIRCUITS.map(({ track }, index) => ({
  name: track.name,
  path: prepareLanePath(track),
  representativeCars: CAR_IDS.filter((_, carIndex) => carIndex % 2 === index % 2),
}))

function finishTime(
  course: (typeof courses)[number],
  car: CarId,
  difficulty: DifficultyId,
): number {
  const run = runLaneCheck({
    path: course.path,
    trackName: course.name,
    seed: 1,
    difficulty,
    car,
    mode: 'solo',
    reversed: false,
    seconds: course.name === 'Harbor Grid' && difficulty === 'hard' ? 75 : 120,
    laps: 1,
  })
  expect(run.vehicles[0]?.recoveries, `${course.name} / ${car} / ${difficulty}`).toBe(0)
  expect(run.stoppedReason, `${course.name} / ${car} / ${difficulty}`).toBe('finished')
  if (course.name === 'Harbor Grid' && difficulty === 'hard') {
    expect(run.issues.filter(issue => issue.code === 'invalid-state')).toEqual([])
    expect(Number.isFinite(run.vehicles[0]?.finishedAt)).toBe(true)
  }
  const finish = run.vehicles[0]?.finishedAt
  expect(finish, `${course.name} / ${car} / ${difficulty}`).toBeTypeOf('number')
  if (finish === null || finish === undefined) throw new Error('Finished race has no finish time')
  return finish
}

it.each(courses)('$name: clean Arcade lap, every car finishes at Hard, representative difficulty order', (course) => {
  const arcade = finishTime(course, 'blue', 'normal')
  expect(arcade, `${course.name} / Blue Arcade`).toBeGreaterThanOrEqual(20)
  expect(arcade, `${course.name} / Blue Arcade`).toBeLessThanOrEqual(40)
  for (const car of CAR_IDS) {
    const hard = finishTime(course, car, 'hard')
    if (!course.representativeCars.includes(car)) continue

    const normal = car === 'blue' ? arcade : finishTime(course, car, 'normal')
    const easy = finishTime(course, car, 'easy')
    // Simple layouts can yield nearly identical times across difficulties.
    // Only fail a meaningful inversion; the tight-course tests protect
    // noticeable differences in difficulty.
    expect(normal, `${course.name} / ${car}: Normal should not meaningfully beat Hard`).toBeGreaterThanOrEqual(hard * 0.99)
    expect(easy, `${course.name} / ${car}: Easy should not meaningfully beat Normal`).toBeGreaterThanOrEqual(normal * 0.99)
  }
}, 120_000)
