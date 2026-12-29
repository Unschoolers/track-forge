import type Phaser from 'phaser'

export type ZoneCamera = Pick<Phaser.Cameras.Scene2D.Camera, 'scrollX' | 'scrollY' | 'width' | 'height' | 'zoom'>

export interface ZoneSprite {
  readonly visible: boolean
  setTexture(key: string, frame: string): ZoneSprite
  setPosition(x: number, y: number): ZoneSprite
  setVisible(visible: boolean): ZoneSprite
  setDisplaySize(width: number, height: number): ZoneSprite
  setRotation(rotation: number): ZoneSprite
  setDepth(depth: number): ZoneSprite
  setFrame(frame: string, updateSize: boolean, updateOrigin: boolean): unknown
  destroy(): void
}

interface ZoneFrame {
  setTrim(...args: Parameters<Phaser.Textures.Frame['setTrim']>): void
}

interface ZoneTexture {
  add(...args: Parameters<Phaser.Textures.Texture['add']>): ZoneFrame | null
}

export interface ZoneScene {
  readonly cameras: { readonly main: ZoneCamera }
  readonly add: { image(x: number, y: number, key: string, frame: string): ZoneSprite }
  readonly textures: { create(key: string, canvas: HTMLCanvasElement): ZoneTexture | null; remove(key: string): unknown }
}
