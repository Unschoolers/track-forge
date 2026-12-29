import type { ZoneKind } from '@/domain/track/sceneryZones'

interface Leaves {
  readonly edge: string
  readonly body: string
  readonly shoot: string
}

interface Blossom {
  readonly petal: string
  readonly pollen: string
  readonly count: number
}

export interface PlantingProfile {
  readonly seed: number
  readonly leaves: Leaves
  readonly branch: string
  readonly blooms: Blossom
  readonly habit: 'crown' | 'fern' | 'hedge' | 'scrub'
  readonly bed?: 'brick' | 'grate' | 'stone'
}

const MEADOW: PlantingProfile = {
  seed: 0x794b, leaves: { edge: '#244b28', body: '#447534', shoot: '#9ba754' }, branch: '#65503a',
  blooms: { petal: '#f6e8c2', pollen: '#e7a546', count: 5 }, habit: 'fern',
}

const PROFILES: Partial<Record<ZoneKind, PlantingProfile>> = {
  forest: MEADOW,
  'dark-forest': {
    seed: 0x78ad, leaves: { edge: '#142f30', body: '#234c42', shoot: '#598675' }, branch: '#695c4d',
    blooms: { petal: '#9abbe4', pollen: '#dbcb9c', count: 4 }, habit: 'crown',
  },
  'city-old-town': {
    seed: 0x81ca, leaves: { edge: '#4e492e', body: '#737538', shoot: '#bca753' }, branch: '#654b37',
    blooms: { petal: '#f5c36f', pollen: '#bc7140', count: 5 }, habit: 'crown', bed: 'brick',
  },
  'city-downtown': {
    seed: 0x20cf, leaves: { edge: '#1e4e43', body: '#397764', shoot: '#83b489' }, branch: '#5e6159',
    blooms: { petal: '#e994a0', pollen: '#ffe3ac', count: 6 }, habit: 'hedge', bed: 'grate',
  },
  'city-industrial': {
    seed: 0x50dd, leaves: { edge: '#444a31', body: '#747b46', shoot: '#c3b684' }, branch: '#725d47',
    blooms: { petal: '#e2c99c', pollen: '#996344', count: 4 }, habit: 'scrub',
  },
  'city-park': {
    seed: 0x174e, leaves: { edge: '#2e5136', body: '#58834b', shoot: '#a0b465' }, branch: '#645341',
    blooms: { petal: '#de7798', pollen: '#f8e4bb', count: 6 }, habit: 'hedge', bed: 'stone',
  },
  'desert-canyon': {
    seed: 0x12e9, leaves: { edge: '#484833', body: '#807651', shoot: '#c0a86d' }, branch: '#875c43',
    blooms: { petal: '#ecbc75', pollen: '#a26c3d', count: 5 }, habit: 'scrub',
  },
  'desert-ghost': {
    seed: 0x8b10, leaves: { edge: '#4d5140', body: '#838a6c', shoot: '#b5bca0' }, branch: '#816d54',
    blooms: { petal: '#eadba8', pollen: '#bd985e', count: 5 }, habit: 'scrub',
  },
  'desert-oasis': {
    seed: 0x18a1, leaves: { edge: '#274d43', body: '#447e61', shoot: '#adbc68' }, branch: '#72925c',
    blooms: { petal: '#fac76e', pollen: '#b46a50', count: 5 }, habit: 'fern',
  },
  'desert-route': {
    seed: 0x477a, leaves: { edge: '#424d3b', body: '#748452', shoot: '#aba952' }, branch: '#857252',
    blooms: { petal: '#ecd369', pollen: '#c29450', count: 5 }, habit: 'scrub',
  },
}

export function zonePlantingProfile(kind: ZoneKind): PlantingProfile {
  return PROFILES[kind] ?? MEADOW
}
