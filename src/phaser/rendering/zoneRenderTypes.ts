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

export interface ZoneMesh {
  readonly visible: boolean
  vertices?: number[]
  indices?: number[]
  setPosition?(x: number, y: number): unknown
  addToDisplayList?(): unknown
  removeFromDisplayList?(): unknown
  indicesOrdered: number[] | null
  useOrderedIndices: boolean
  setScale(scale: number): unknown
  setRotation(angle: number): unknown
  setDepth(depth: number): unknown
  setVisible(visible: boolean): unknown
  destroy(): void
}

export type PoolableZoneMesh = ZoneMesh & Required<Pick<ZoneMesh, 'vertices' | 'indices' | 'setPosition' | 'addToDisplayList' | 'removeFromDisplayList'>>

export interface ZoneScene {
  readonly renderer: { readonly type: number }
  readonly cameras: { readonly main: ZoneCamera }
  readonly add: {
    image(x: number, y: number, key: string, frame: string): ZoneSprite
    mesh2d(x: number, y: number, key: string, vertices: number[], indices: number[]): ZoneMesh
  }
  readonly textures: { create(key: string, canvas: HTMLCanvasElement): ZoneTexture | null; remove(key: string): unknown }
}
