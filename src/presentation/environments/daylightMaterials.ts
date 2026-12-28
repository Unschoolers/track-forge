import type { SurfaceId } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

// Calm the repeating texture underneath the car. Keep a different asphalt
// undertone in each environment, especially the blue felt of the toy track.
const DAYLIGHT = {
  grass: { ground: 'rgba(67,107,102,.36)', street: 'rgba(32,36,55,.28)' },
  desert: { ground: 'rgba(255,184,100,.10)', street: 'rgba(42,39,49,.32)' },
  cityscape: { ground: 'rgba(147,164,183,.24)', street: 'rgba(22,29,49,.30)' },
  'kids-room': { ground: 'rgba(22,29,75,.28)', street: 'rgba(35,43,68,.28)' },
} satisfies Record<TrackEnvironmentId, { ground: string; street: string }>

export function gradeDayGround(context: CanvasRenderingContext2D, environment: TrackEnvironmentId): void {
  const { width, height } = context.canvas
  context.save()
  context.globalCompositeOperation = 'source-atop'
  context.fillStyle = DAYLIGHT[environment].ground
  context.fillRect(0, 0, width, height)
  context.restore()
}

// Cross-track falloff only. Both ends of the strip have identical illumination,
// so corners, closed circuits, bridges and tile boundaries retain their phase.
export function finishRoadMaterial(context: CanvasRenderingContext2D, environment: TrackEnvironmentId, surface: SurfaceId): void {
  const { width, height } = context.canvas
  context.save()
  context.globalCompositeOperation = 'source-atop'
  context.fillStyle = surface === 'street' ? DAYLIGHT[environment].street
    : surface === 'ice' ? 'rgba(153,221,249,.23)' : 'rgba(203,127,64,.17)'
  context.fillRect(0, 0, width, height)
  const finish = context.createLinearGradient(0, 0, width, 0)
  const edge = surface === 'ice' ? 'rgba(228,254,255,.54)' : 'rgba(14,16,36,.44)'
  const shoulder = surface === 'dirt' ? 'rgba(255,198,120,.26)' : 'rgba(255,223,182,.08)'
  const wear = surface === 'street' ? 'rgba(13,17,36,.13)' : 'rgba(53,32,22,.12)'
  for (const side of [0, 1]) {
    finish.addColorStop(side, edge)
    finish.addColorStop(Math.abs(side - .064), shoulder)
    finish.addColorStop(Math.abs(side - .22), surface === 'ice' ? 'rgba(202,240,255,.12)' : wear)
  }
  finish.addColorStop(.5, 'rgba(255,247,220,.035)')
  context.fillStyle = finish
  context.fillRect(0, 0, width, height)
  context.restore()
}
