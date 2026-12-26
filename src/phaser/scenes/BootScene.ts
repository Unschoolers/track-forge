import { stabilizeTextureIndex } from '@/phaser/rendering/textureIndex'
import Phaser from 'phaser'

export class BootScene extends Phaser.Scene {
  constructor() {
    super({ key: 'BootScene' })
  }

  create(): void {
    stabilizeTextureIndex(this.renderer)
    this.cameras.main.setBackgroundColor('#2d7344')
  }
}
