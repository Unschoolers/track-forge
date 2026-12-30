import type Phaser from 'phaser'
import { targetRadius, type ObjectivePoint } from '@/domain/playground/model'

const TOKEN = { shadow: 17, radius: 15, inset: 10, lift: 3, sparkle: 4, stroke: 2 }
const RINGS = { band: .68, bull: .28, spot: .12, edge: 4, hairline: 2 }
const OPACITY = { shadow: .44, target: .72, band: .92 }
const INK = { black: 0x161a22, shadow: 0x73390f, orange: 0xff8d18, gold: 0xffcc37, ivory: 0xfff8d6, red: 0xf24628 }

export function drawCoin(graphics: Phaser.GameObjects.Graphics, { x, y, scale = 1 }: ObjectivePoint) {
  const { shadow, radius, inset, lift, sparkle, stroke } = TOKEN
  graphics.fillStyle(INK.black, OPACITY.shadow).fillCircle(x, y + lift * scale, shadow * scale)
  graphics.fillStyle(INK.shadow).fillCircle(x, y + lift * scale, radius * scale)
  graphics.fillStyle(INK.gold).fillCircle(x, y, radius * scale)
  graphics.lineStyle(stroke * scale, INK.ivory).strokeCircle(x, y, radius * scale)
  graphics.lineStyle(stroke * scale, INK.orange).strokeCircle(x, y, inset * scale)
  graphics.fillStyle(INK.ivory).fillTriangle(x, y - inset * scale, x - sparkle * scale, y, x + sparkle * scale, y)
  graphics.fillStyle(INK.orange).fillTriangle(x, y + inset * scale, x - sparkle * scale, y, x + sparkle * scale, y)
}

export function drawTarget(graphics: Phaser.GameObjects.Graphics, target: ObjectivePoint) {
  const { x, y, scale = 1 } = target
  const radius = targetRadius(target)
  graphics.fillStyle(INK.red, OPACITY.target).fillCircle(x, y, radius)
  graphics.lineStyle(RINGS.edge * scale, INK.ivory).strokeCircle(x, y, radius)
  graphics.lineStyle(RINGS.hairline * scale, INK.black).strokeCircle(x, y, radius + RINGS.hairline * scale)
  graphics.fillStyle(INK.ivory, OPACITY.band).fillCircle(x, y, radius * RINGS.band)
  graphics.fillStyle(INK.red).fillCircle(x, y, radius * RINGS.bull)
  graphics.fillStyle(INK.ivory, OPACITY.band).fillCircle(x, y, radius * RINGS.spot)
}
