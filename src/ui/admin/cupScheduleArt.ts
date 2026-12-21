import { avatarAsset, type RacerAvatar } from '@/domain/contentStudio/racers'
import { CAR_SPECS } from '@/domain/config'
import type { AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { racerPortrait } from '@/presentation/racerArtwork'
import { titleArtworkByCar } from '@/ui/components/titlePresentation'
import { element } from '@/ui/dom'
import { builtInPortrait, loadRacerPortrait } from './contentStudio/racerEditorArtwork'
import type { RacerClient } from './contentStudio/racerClient'

export function scheduleRacerName(slot: AdminCupCalendarSlot): string {
  return (slot.racerReward ?? slot.configuration.racerReward)?.label ?? `${CAR_SPECS[slot.configuration.snapshot.car].name} World Cup racer`
}

const MAX_INITIALS = 2
function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, MAX_INITIALS).map(word => Array.from(word)[0]?.toLocaleUpperCase() ?? '').join('') || '?'
}

function portraitArt(name: string): HTMLElement {
  const portrait = element('span', 'admin-schedule-portrait', initials(name))
  portrait.title = `${name} portrait unavailable.`
  return portrait
}

function setPortrait(portrait: HTMLElement, name: string, src: string): void {
  const image = element('img')
  image.alt = `${name} portrait`
  image.decoding = 'async'
  image.addEventListener('error', () => {
    portrait.textContent = initials(name)
    portrait.title = `${name} portrait unavailable.`
  }, { once: true })
  portrait.replaceChildren(image)
  portrait.title = `${name} portrait`
  image.src = src
}

export function createCupScheduleArt(client?: Pick<RacerClient, 'readAsset'>): (slot: AdminCupCalendarSlot) => HTMLElement {
  const uploads = new Map<string, Promise<string>>()

  function loadUpload(avatar: Extract<RacerAvatar, { id: string }>): Promise<string> | undefined {
    if (!client) return
    const key = `${avatar.id}@${avatar.revision}`
    let request = uploads.get(key)
    if (!request) {
      request = loadRacerPortrait(client, avatar)
      uploads.set(key, request)
    }
    return request
  }

  return slot => {
    const car = slot.configuration.snapshot.car
    const name = scheduleRacerName(slot)
    const art = element('span', 'admin-schedule-art')
    const vehicle = element('img', 'admin-schedule-vehicle')
    vehicle.alt = `${CAR_SPECS[car].name} featured car`
    vehicle.decoding = 'async'
    vehicle.addEventListener('error', () => {
      const fallback = element('span', 'admin-schedule-vehicle', CAR_SPECS[car].name)
      fallback.title = 'Featured car artwork unavailable.'
      vehicle.replaceWith(fallback)
    }, { once: true })
    vehicle.src = titleArtworkByCar[car]

    const portrait = portraitArt(name)
    art.append(vehicle, portrait)
    const racer = slot.racerReward ?? slot.configuration.racerReward
    const avatar = racer ? avatarAsset(racer, 'Common') : undefined
    if (!avatar) {
      setPortrait(portrait, name, racerPortrait(car, 'Common'))
    } else if ('id' in avatar) {
      const request = loadUpload(avatar)
      if (request !== undefined) {
        portrait.title = `Loading ${name} portrait.`
        void request.then(src => setPortrait(portrait, name, src), error => {
          portrait.title = `${name} portrait unavailable. ${error instanceof Error ? error.message : 'Retry the schedule.'}`
        })
      }
    } else {
      const src = builtInPortrait(avatar)
      if (src) setPortrait(portrait, name, src)
    }
    return art
  }
}
