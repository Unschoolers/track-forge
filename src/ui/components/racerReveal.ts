import type { CarId } from '@/domain/carId'
import { racerCardRarity, type RacerCardAward, type RacerCardRarity } from '@/domain/progression/racerCards'
import { weeklyCup } from '@/domain/race/cupLeaderboard'
import { CAR_SPECS } from '@/domain/config'
import { racerArtwork } from '@/presentation/racerArtwork'
import { element, createUiSurface } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

export function racerCardWeek(week: number): string {
  const format = (time: number) => new Date(time).toISOString().slice(0, 10)
  const cup = weeklyCup(week)
  return format(cup.startsAt) + ' – ' + format(cup.endsAt - 1)
}

export function createRacerReveal(car: CarId, close: () => void, award: RacerCardAward,
  equip?: () => void, autoReveal = false, preview = false): HTMLElement {
  const root = createUiSurface('section', 'racer-reveal', 'artwork')
  root.setAttribute('aria-label', 'Weekly Cup card')
  const rarity = racerCardRarity(award.rank, award.entrants)
  const stage = element('div', 'racer-reveal-stage')
  const card = createUiSurface('div', 'racer-reveal-card', 'artwork')
  const back = element('div', 'racer-reveal-back', 'TRACK FORGE')
  const front = element('div', 'racer-reveal-front')
  const foil = element('span', 'racer-reveal-foil')
  foil.setAttribute('aria-hidden', 'true')
  const art = element('img')
  art.draggable = false
  art.alt = ''
  const caption = element('strong', 'racer-reveal-caption')
  const badge = element('span', 'racer-card-rank')
  front.append(foil, art, caption, badge)
  card.append(back, front)
  stage.append(card)
  function tilt(event: PointerEvent): void {
    if (card.dataset.revealed !== 'true' || (event.pointerType !== 'mouse' && !event.buttons)) return
    const bounds = stage.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    const x = Math.max(-.5, Math.min(.5, (event.clientX - bounds.left) / bounds.width - .5))
    const y = Math.max(-.5, Math.min(.5, (event.clientY - bounds.top) / bounds.height - .5))
    card.dataset.inspecting = 'true'
    card.style.setProperty('--card-tilt-x', (-y * 16) + 'deg')
    card.style.setProperty('--card-tilt-y', (x * 20) + 'deg')
    card.style.setProperty('--card-foil-x', (x * 44) + '%')
  }
  stage.addEventListener('pointerdown', tilt)
  stage.addEventListener('pointermove', tilt)
  for (const event of ['pointerleave', 'pointerup', 'pointercancel']) {
    stage.addEventListener(event, () => { delete card.dataset.inspecting })
  }
  const status = element('p', 'modal-subtitle')
  status.setAttribute('aria-live', 'polite')

  function renderArt(selected: RacerCardRarity): void {
    card.dataset.rarity = selected
    art.src = racerArtwork(car, selected)
    caption.textContent = selected
    badge.textContent = (preview ? 'Example #' : 'World #') + award.rank
  }

  function reveal(skip = false): void {
    card.dataset.instant = String(skip)
    card.dataset.revealed = 'true'
    front.setAttribute('aria-hidden', 'false')
    back.setAttribute('aria-hidden', 'true')
    status.textContent = CAR_SPECS[car].name + ' Racer · ' + rarity + (preview ? ' · Preview only' : ' · World #' + award.rank + ' · ' + racerCardWeek(award.week))
    flip.textContent = 'Continue'
    skipButton.hidden = true
    equipButton.hidden = !equip
    if (skip) flip.focus()
  }

  function reset(): void {
    card.dataset.instant = 'true'
    card.dataset.revealed = 'false'
    delete card.dataset.inspecting
    front.setAttribute('aria-hidden', 'true')
    back.setAttribute('aria-hidden', 'false')
    renderArt(rarity)
    status.textContent = preview ? 'Simulated card reveal' : 'Weekly Cup complete'
    flip.textContent = 'Tap to reveal'
    skipButton.hidden = false
    equipButton.hidden = true
  }

  const flip = createMenuAction('Tap to reveal', 'racer-reveal-flip', () => {
    if (card.dataset.revealed === 'true') close()
    else reveal()
  }, 'primary')
  const skipButton = createMenuAction('Skip', 'racer-reveal-skip', () => reveal(true))
  const equipButton = createMenuAction('Equip', 'racer-reveal-equip', () => equip?.())
  const actions = element('div', 'racer-reveal-actions')
  actions.append(flip, skipButton, equipButton)
  root.append(stage, status, actions)
  reset()
  if (award.revealed) reveal(true)
  else if (autoReveal) requestAnimationFrame(() => requestAnimationFrame(() => {
    if (root.isConnected && card.dataset.revealed !== 'true') reveal()
  }))
  return root
}
