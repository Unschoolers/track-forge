import type Phaser from 'phaser'

// Stylized cycle length avoids strobing at normal race speeds.
const TREAD_CYCLE_DISTANCE = 12
const MAX_FRAME_SECONDS = .1
const BLUR_SPEED = 180
const TREAD_DEPTH_OFFSET = .001

/** The source art faces +X. Travel advances the tread, not the vehicle simulation. */
export function advanceTreadPhase(phase: number, speed: number, deltaSeconds: number): number {
  const distance = speed * Math.max(0, Math.min(MAX_FRAME_SECONDS, deltaSeconds))
  const next = phase + distance / TREAD_CYCLE_DISTANCE
  return next - Math.floor(next)
}

/** Only replace the interior tread pixels; the original lit body, fenders,
 * silhouette and tire edges remain visible underneath this small overlay. */
export const monsterTruckTreadFragment = `
precision mediump float;
varying vec2 outTexCoord;
uniform sampler2D artwork;
uniform float phase;
uniform float blur;

float band(float value, float lo, float hi, float feather) {
  return smoothstep(lo, lo + feather, value) * (1.0 - smoothstep(hi - feather, hi, value));
}

vec3 tread(vec2 p, float start, float offset) {
  // Wrap within a central, repeating strip of the source tire.
  float local = mod(p.x - start - offset, 48.0);
  float x = start + local;
  vec3 a = texture2D(artwork, vec2(x / 768.0, 1.0 - p.y / 611.0)).rgb;
  // Blend the wrap seam over a short distance rather than cutting a hard line.
  vec3 b = texture2D(artwork, vec2((x + 192.0) / 768.0, 1.0 - p.y / 611.0)).rgb;
  return mix(b, a, smoothstep(0.0, 12.0, local));
}

void main() {
  vec2 p = vec2(outTexCoord.x * 768.0, (1.0 - outTexCoord.y) * 611.0);
  float left = band(p.x, 48.0, 305.0, 36.0);
  float right = band(p.x, 461.0, 718.0, 36.0);
  float vertical = band(p.y, 12.0, 137.0, 20.0) + band(p.y, 474.0, 599.0, 20.0);
  float mask = (left + right) * vertical;
  if (mask < .001) { gl_FragColor = vec4(0.0); return; }
  float start = p.x < 384.0 ? 120.0 : 535.0;
  float offset = phase * 192.0;
  vec3 color = tread(p, start, offset);
  if (blur > .001) {
    vec3 before = tread(p, start, offset - blur * 10.0);
    vec3 after = tread(p, start, offset + blur * 18.0);
    color = mix(color, (before + after) * .5, blur * .65);
  }
  float alpha = texture2D(artwork, outTexCoord).a * mask * .90;
  gl_FragColor = vec4(color * alpha, alpha);
}`

/** One lazy, race-owned overlay for the local Monster Truck. No texture uploads
 * or per-frame canvas allocations, and no shader for stock or static modes. */
export class MonsterTruckTreads {
  private shader: Phaser.GameObjects.Shader | undefined
  private phase = 0
  private blur = 0
  private delta = 0
  private used = false

  constructor(private readonly scene: Phaser.Scene) {}

  beginFrame(deltaSeconds: number, running: boolean): void {
    this.delta = running ? deltaSeconds : 0
    this.used = false
  }

  draw(body: Phaser.GameObjects.Image, key: string, speed: number): void {
    if (this.used) return
    this.used = true
    this.phase = advanceTreadPhase(this.phase, speed, this.delta)
    this.blur = Math.min(1, Math.abs(speed) / BLUR_SPEED)
    if (!this.shader && this.phase === 0 && this.blur === 0) return
    const shader = this.shader ?? this.create(body, key)
    shader.setDepth(body.depth + TREAD_DEPTH_OFFSET).setSize(body.displayWidth, body.displayHeight)
      .setOrigin(body.originX, body.originY).setPosition(body.x, body.y)
      .setRotation(body.rotation).setVisible(true)
  }

  private create(body: Phaser.GameObjects.Image, key: string): Phaser.GameObjects.Shader {
    const shader = this.scene.add.shader({
      name: 'trackforge-monster-truck-treads',
      fragmentSource: monsterTruckTreadFragment,
      setupUniforms: (setUniform: (name: string, value: number) => void) => {
        setUniform('artwork', 0)
        setUniform('phase', this.phase)
        setUniform('blur', this.blur)
      },
    }, body.x, body.y, body.displayWidth, body.displayHeight, [key])
    this.shader = shader
    return shader
  }

  endFrame(): void {
    if (!this.used) this.shader?.setVisible(false)
  }

  destroy(): void {
    this.shader?.destroy()
    this.shader = undefined
  }
}
