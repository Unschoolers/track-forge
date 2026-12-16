import { adminStatus } from '../adminComponents'
import { createUiSurface, element } from '@/ui/dom'
import './operations.css'
import type { CheckState } from './productionStatus'

type ObjectRecord = Record<string, unknown>

function record(value: unknown): ObjectRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid dependency health response.')
  return value as ObjectRecord
}

function checkedAt(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(new Date(value).getTime())) throw new Error('Invalid health timestamp.')
  return new Date(value).toLocaleString()
}

function decodeDependencies(value: unknown) {
  const data = record(value)
  const cosmos = record(data.cosmos)
  const api = record(data.api)
  const telemetry = record(data.telemetry)
  if (data.schemaVersion !== 1 || api.status !== 'reachable' || cosmos.source !== 'players-container-metadata' ||
    (cosmos.status !== 'healthy' && cosmos.status !== 'unavailable') || telemetry.status !== 'unavailable') {
    throw new Error('Invalid dependency health response.')
  }
  return { metadataAvailable: cosmos.status === 'healthy', checked: checkedAt(cosmos.checkedAt), updated: checkedAt(data.checkedAt) }
}

export function serviceRow(title: string, status: string, explanation: string, tone: 'neutral' | 'attention' | 'healthy') {
  const row = createUiSurface('div', 'admin-operations-service', 'dense')
  const heading = element('div', 'admin-operations-service-heading')
  heading.append(element('strong', '', title), adminStatus(status, tone))
  row.append(heading, element('p', 'admin-muted', explanation))
  return row
}

function unavailableServices() {
  return [
    serviceRow('Race verification', 'Unknown', 'No verification health data yet.', 'neutral'),
    serviceRow('Rewards & Cup reconciliation', 'Unknown', 'No reward pipeline health data yet.', 'neutral'),
    serviceRow('Authentication & cloud sync', 'Unknown', 'No sign-in or sync health data yet.', 'neutral'),
  ]
}

export function createDependencyHealth(request: () => Promise<unknown>, isCurrent: () => boolean, onCheck?: (state: CheckState) => void, apiRow?: HTMLElement) {
  const section = createUiSurface('section', 'admin-case admin-operations-health', 'dense')
  const state = element('p', 'admin-muted', 'Checking dependencies…')
  state.setAttribute('role', 'status')
  const grid = element('div', 'admin-operations-grid')
  if (apiRow) grid.append(apiRow)
  const dependencies = element('div', 'admin-operations-grid')
  dependencies.append(serviceRow('Database', 'Checking', 'Read-only players container metadata.', 'neutral'), ...unavailableServices())
  section.append(element('p', 'admin-kicker', 'SYSTEM CHECKS'), element('h2', '', 'Dependency health'), grid)
  grid.append(dependencies)
  const diagnostics = element('details', 'admin-system-details')
  diagnostics.append(element('summary', '', 'Check timestamps'), state)
  section.append(diagnostics)
  async function load() {
    try {
      const data = decodeDependencies(await request())
      if (!isCurrent()) return
      onCheck?.(data.metadataAvailable ? 'reachable' : 'unavailable')
      state.textContent = `Checked ${data.updated}`
      const metadata = data.metadataAvailable ? 'Metadata reachable' : 'Probe unavailable'
      dependencies.replaceChildren(serviceRow('Database', metadata,
        `Cosmos DB players container metadata checked ${data.checked}. Item reads, writes and other containers are not verified.`,
        data.metadataAvailable ? 'healthy' : 'attention'), ...unavailableServices())
    } catch {
      if (!isCurrent()) return
      onCheck?.('unavailable')
      state.textContent = 'Dependency health unavailable. The API may still be reachable.'
      dependencies.replaceChildren(serviceRow('Database', 'Unknown', 'No current metadata observation.', 'neutral'), ...unavailableServices())
    }
  }
  void load()
  return section
}
