import { adminStatus } from '../adminComponents'
import { createUiSurface, element } from '@/ui/dom'
import './operations.css'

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

function serviceRow(title: string, status: string, explanation: string, tone: 'neutral' | 'attention' | 'healthy') {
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

export function createDependencyHealth(request: () => Promise<unknown>, isCurrent: () => boolean) {
  const section = createUiSurface('section', 'admin-case admin-operations-health', 'dense')
  const state = element('p', 'admin-muted', 'Checking dependencies…')
  state.setAttribute('role', 'status')
  const grid = element('div', 'admin-operations-grid')
  grid.append(serviceRow('Cosmos DB', 'Checking', 'Read-only players container metadata.', 'neutral'), ...unavailableServices())
  section.append(element('p', 'admin-kicker', 'SYSTEM CHECKS'), element('h2', '', 'Dependency health'), state, grid)
  async function load() {
    try {
      const data = decodeDependencies(await request())
      if (!isCurrent()) return
      state.textContent = `Checked ${data.updated}`
      const metadata = data.metadataAvailable ? 'Metadata reachable' : 'Probe unavailable'
      grid.replaceChildren(serviceRow('Cosmos DB', metadata,
        `Players container metadata checked ${data.checked}. Item reads, writes and other containers are not verified.`,
        data.metadataAvailable ? 'healthy' : 'attention'), ...unavailableServices())
    } catch {
      if (!isCurrent()) return
      state.textContent = 'Dependency health unavailable. The API may still be reachable.'
      grid.replaceChildren(serviceRow('Cosmos DB', 'Unknown', 'No current metadata observation.', 'neutral'), ...unavailableServices())
    }
  }
  void load()
  return section
}
