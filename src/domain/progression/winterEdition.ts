export const FORGE_PASS = {
  id: 'winter-legends-2026',
  title: 'Winter Legends',
  startsAt: Date.parse('2026-12-21T00:00:00Z'),
  endsAt: Date.parse('2027-01-18T00:00:00Z'),
  levels: 20,
} as const
export const WINTER_EDITION = FORGE_PASS.id

export const SEASON_CHAMPIONSHIP = {
  id: FORGE_PASS.id,
  title: `${FORGE_PASS.title} Championship`,
  startsAt: FORGE_PASS.startsAt,
  weeks: [20815, 20822, 20829, 20836],
  countedCups: 3,
  points: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
} as const
