import { applyDriftEdit } from '@/domain/editor/driftRoadEdit'

export function editDriftRoad(...args: Parameters<typeof applyDriftEdit>) {
  return applyDriftEdit(...args).state
}
