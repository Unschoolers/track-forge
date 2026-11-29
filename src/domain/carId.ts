export const CAR_IDS = ['blue', 'red', 'green', 'yellow'] as const
export type CarId = (typeof CAR_IDS)[number]

export function isCarId(value: unknown): value is CarId {
  return typeof value === 'string' && CAR_IDS.some(id => id === value)
}
