import type { CarId } from '@/domain/model'
import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import { CAR_SPECS } from '@/domain/config'

export type GarageMode = boolean | 'pause' | 'weekly-cup' | 'weekly-cup-stock' | 'weekly-cup-tuned'

function garageSubtitle(mode: GarageMode, car: CarId): string {
  if (mode === true) return `${vehicleBodyLabel(car)} · ${CAR_SPECS[car].role}`
  if (mode === 'weekly-cup-tuned') return 'Tuning locks when a run starts.'
  if (mode === 'weekly-cup-stock') return 'Weekly Cup uses stock performance.'
  return mode === 'weekly-cup' ? 'Weekly Cup preparation' : ''
}

function garageTitle(mode: GarageMode, car: CarId): string {
  if (mode === 'weekly-cup' || mode === 'weekly-cup-tuned') return `Tune ${vehicleBodyLabel(car)}`
  return mode === true ? 'Tune car' : 'Garage'
}

export function garageModePresentation(mode: GarageMode, car: CarId) {
  const weeklyPreparation = mode === 'weekly-cup'
  const stockCup = mode === 'weekly-cup-stock'
  const tunedCup = mode === 'weekly-cup-tuned'
  const resultRematch = mode === true
  const tuneOnly = resultRematch || weeklyPreparation
  const pauseRetry = mode === 'pause'
  const saveOnStart = pauseRetry || tuneOnly
  return {
    weeklyPreparation, tuneOnly, stockCup, tunedCup, resultRematch, lockCar: tuneOnly || stockCup || tunedCup, saveOnStart,
    title: garageTitle(mode, car),
    subtitle: garageSubtitle(mode, car),
    startLabel: weeklyPreparation ? 'Start Weekly Cup' : pauseRetry ? 'Retry' : 'Race again',
    startAction: weeklyPreparation ? 'start-weekly-cup' : 'garage-race-again',
    saveStyle: saveOnStart ? 'secondary' as const : 'primary' as const,
    startStyle: saveOnStart ? 'primary' as const : 'secondary' as const,
  }
}
