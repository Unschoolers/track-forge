export const METALLIC_DIRECTIONS = 24
export const METALLIC_ANGLE_STEP = 2 * Math.PI / METALLIC_DIRECTIONS
export const METALLIC_STUDIO_ANGLE = -1.15

/** World-space illumination expressed as an azimuth on the rotating body. */
export function metallicReflectionFrame(heading: number, lightAngle: number): number {
  const index = Math.round((lightAngle - heading) / METALLIC_ANGLE_STEP)
  return (index % METALLIC_DIRECTIONS + METALLIC_DIRECTIONS) % METALLIC_DIRECTIONS
}

/** Two banks of reflected sky and shadow. The mask is the same painted
 * footprint as the diffuse bitmap, including transparent edge coverage. */
export function drawMetallicReflection(
  context: CanvasRenderingContext2D, mask: HTMLCanvasElement, angle: number, night: boolean,
): void {
  const { width, height } = mask
  const dx = Math.cos(angle), dy = Math.sin(angle)
  const reach = Math.hypot(width * dx, height * dy) * .42
  const gradient = context.createLinearGradient(
    width / 2 - dx * reach, height / 2 - dy * reach,
    width / 2 + dx * reach, height / 2 + dy * reach,
  )
  gradient.addColorStop(0, '#16213900')
  gradient.addColorStop(.26, night ? '#0b193d34' : '#17213354')
  gradient.addColorStop(.39, '#16213900')
  gradient.addColorStop(.48, night ? '#769dd967' : '#fff3cf9c')
  gradient.addColorStop(.54, night ? '#c3dfffed' : '#fff8e6f0')
  gradient.addColorStop(.57, night ? '#8ab5f365' : '#e9f5ff83')
  gradient.addColorStop(.62, '#2e496700')
  gradient.addColorStop(.71, night ? '#101b3b42' : '#202e4c60')
  gradient.addColorStop(.84, night ? '#b5d1ff43' : '#d9eeff75')
  gradient.addColorStop(1, '#b5d1ff00')
  context.clearRect(0, 0, width, height)
  context.fillStyle = gradient
  context.fillRect(0, 0, width, height)
  context.globalCompositeOperation = 'destination-in'
  context.drawImage(mask, 0, 0)
  context.globalCompositeOperation = 'source-over'
}
