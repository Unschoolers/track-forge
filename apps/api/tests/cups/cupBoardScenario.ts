import { testRequest } from '../httpScenario.js'

interface WeeklyBoardRequestOptions {
  board?: string
  difficulty?: string
  response?: string
  query?: Record<string, string>
  json?: unknown
}

export function weeklyBoardRequest(
  method: string,
  week: number,
  { board = 'weekly-v2', difficulty = 'normal', response, query, json }: WeeklyBoardRequestOptions = {},
) {
  return testRequest(method, {
    query: { board, difficulty, week: String(week), ...(response ? { response } : {}), ...query },
    json,
  })
}
