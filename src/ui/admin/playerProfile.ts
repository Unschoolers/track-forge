import { selectProfileAvatar } from '@/domain/progression/profileAvatars'
import { decodeRacerCardAwards } from '@/domain/progression/racerCards'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { decodeAvatarRewards } from '@/domain/progression/seasonalQuest'
import { button, createUiSurface, element } from '@/ui/dom'
import { playerGarage } from './playerGarage'
import { playerProgress } from './playerProgress'
import './playerProfile.css'
import type { playerSupportActions } from './playerSupportActions'

type Progress = Record<string, unknown>

function identity(name: string, id: string | undefined, progress: Progress) {
  const header = createUiSurface('section', 'admin-driver', 'artwork')
  const ownedOutfits = Array.isArray(progress.ownedOutfits) ? progress.ownedOutfits.filter(item => typeof item === 'string') : []
  const equippedOutfits = progress.equippedOutfits && typeof progress.equippedOutfits === 'object' ? progress.equippedOutfits : {}
  const selected = selectProfileAvatar({
    ...(typeof progress.profileAvatarId === 'string' || progress.profileAvatarId === null ? { profileAvatarId: progress.profileAvatarId } : {}),
    ownedOutfits,
    equippedOutfits,
    avatarRewards: decodeAvatarRewards(progress.avatarRewards, ownedOutfits) ?? [],
    racerCards: decodeRacerCardAwards(progress.racerCards) ?? [],
  })
  const portrait = createRacerPortrait(name, selected)
  portrait.classList.add('admin-driver-avatar')
  const info = element('div')
  info.append(element('p', 'admin-kicker', 'DRIVER PROFILE'), element('h2', '', name))
  if (id) info.append(element('p', 'admin-muted', `Account ID · ${id}`))
  const last = progress.lastConnectedAt
  const date = typeof last === 'number' && Number.isFinite(last) ? new Date(last) : undefined
  const seen = date && Number.isFinite(date.getTime()) ? `${date.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })} UTC` : 'Unavailable'
  header.append(portrait, info, element('p', 'admin-muted', `Last recorded connection · ${seen}`))
  return header
}

function paintHistory(progress: Progress) {
  const section = createUiSurface('section', 'admin-case admin-history', 'dense')
  section.append(element('h3', '', 'Recent paint activity'))
  const flags = progress.optionalData as { paintHistory?: string } | undefined
  const rows = flags?.paintHistory === 'unavailable' ? undefined : progress.recentPaint
  if (!Array.isArray(rows) || !rows.length) {
    section.append(element('p', 'admin-muted', Array.isArray(rows) ? 'No paint activity recorded.' : 'Paint history unavailable.'))
    return section
  }
  for (const row of rows) {
    if (!row || typeof row.type !== 'string' || !Number.isSafeInteger(row.at) || !Number.isSafeInteger(row.delta)) continue
    const value = element('strong', '', (row.delta > 0 ? '+' : '') + row.delta)
    const line = element('div', 'admin-history-item')
    line.append(element('span', '', row.type.replaceAll('-', ' ')), element('time', 'admin-muted', new Date(row.at).toLocaleString()), value)
    section.append(line)
  }
  return section
}

interface PlayerProfileOptions {
  name: string
  id: string | undefined
  progress: Progress
  details: HTMLElement
  support: ReturnType<typeof playerSupportActions>
}

export function playerProfile({ name, id, progress, details, support }: PlayerProfileOptions) {
  const profile = element('div', 'admin-profile')
  const panes = [playerGarage(progress, support.builds), playerProgress(progress), paintHistory(progress), details]
  const nav = createUiSurface('nav', 'admin-profile-nav')
  nav.setAttribute('aria-label', 'Player details')
  const controls = ['Garage', 'Progress', 'History', 'Diagnostics'].map((label, index) =>
    button(label, `admin-profile-${label.toLowerCase()}`, () => show(index), 'tf-menu-action'))
  function show(index: number) {
    panes.forEach((pane, i) => { pane.hidden = i !== index })
    controls.forEach((control, i) => { control.setAttribute('aria-pressed', String(i === index)) })
  }
  nav.append(...controls)
  show(0)
  profile.append(identity(name, id, progress), ...support.elements, nav, ...panes)
  return profile
}
