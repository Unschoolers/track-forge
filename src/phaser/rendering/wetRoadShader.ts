import { puddleBasinGLSL } from '@/presentation/stormPuddles'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

// The mask's blue channel selects a finish. Red/green still carry the tangent.
export const WET_SURFACE = { verge: 0, dirt: 66, ice: 150, street: 255 } as const

const DAY_WET_ROAD = {
  grass: { verge: 'vec3(.076,.083,.047)', shade: '.59', sky: 'vec3(.92,1.02,1.04)', mirror: '.92', distortion: 'vec2(10.0,5.0)' },
  desert: { verge: 'vec3(.18,.102,.065)', shade: '.64', sky: 'vec3(1.04,.99,.95)', mirror: '.69', distortion: 'vec2(5.0,4.0)' },
  cityscape: { verge: 'vec3(.046,.068,.091)', shade: '.66', sky: 'vec3(.94,1.02,1.12)', mirror: '.93', distortion: 'vec2(13.0,3.0)' },
  'kids-room': { verge: 'vec3(.11,.071,.102)', shade: '.43', sky: 'vec3(1.08,.98,1.05)', mirror: '.78', distortion: 'vec2(6.0,5.0)' },
} as const satisfies Record<TrackEnvironmentId, { verge: string; shade: string; sky: string; mirror: string; distortion: string }>

const reflectionFunctions = `float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

vec3 reflection(vec4 source, vec2 world, vec3 n) {
  vec2 delta = source.xy - world;
  float radius = source.z;
  if (radius < 1.0 || dot(delta, delta) > radius * radius * 2.25) return vec3(0.0);
  vec2 across = vec2(viewAxis.y, -viewAxis.x);
  vec2 distorted = delta + n.xy * 12.0;
  float along = dot(distorted, viewAxis);
  float side = dot(distorted, across);
  float streak = exp(-4.0 * (side * side / (radius * radius * .16) + along * along / (radius * radius)));
  vec3 halfVector = normalize(normalize(vec3(delta, radius * .6)) + vec3(0.0, 0.0, 1.0));
  float specular = pow(max(dot(n, halfVector), 0.0), 14.0);
  vec3 tint = source.w < 0.0 ? vec3(1.0, .08, .13) : (radius > 75.0 ? vec3(1.0, .63, .27) : vec3(.80, .91, 1.0));
  return tint * streak * (.25 + .75 * specular) * abs(source.w);
}

float wetCloud(vec2 point) {
  vec2 cell = floor(point);
  vec2 blend = smoothstep(0.0, 1.0, fract(point));
  vec4 x = fract((cell.x + vec4(0.0, 1.0, 0.0, 1.0)) * .1031);
  vec4 y = fract((cell.y + vec4(0.0, 0.0, 1.0, 1.0)) * .11369);
  vec4 corner = fract((x * 37.1 + y * 27.7) * (x * y + .731));
  vec2 row = mix(corner.xz, corner.yw, blend.x);
  return mix(row.x, row.y, blend.y);
}

`

const daylightAsphalt = (skyTint: string) => `
  // Skew a coarse cloud field and break up its edges with existing asphalt grain.
  float glint = dot(micro, vec2(.78, -.62));
  float grain = smoothstep(-.21, .26, glint);
  vec2 skyUV = vec2(dot(world, vec2(.034,.013)), dot(world, vec2(-.012,.048)));
  float cloud = wetCloud(skyUV + micro * .78);
  float film = smoothstep(.20, .74, basin + (cloud - .5) * .16);
  float cloudEdge = smoothstep(.34, .76, cloud + glint * .22);
  float skyGlint = film * cloudEdge * (.76 + grain * .24);
  vec3 dayReflection = mix(vec3(.023,.032,.042), vec3(.55,.69,.77) * ${skyTint}, skyGlint);
  dayReflection += film * grain * vec3(.075,.082,.089);
`

const mediumRainImpacts = `
  // Independent subcell scatter keeps tiny brief hits off a visible grid.
  if (night < .5 && time > 0.0 && film > .32) {
    vec2 cell = world / 15.0;
    vec3 seed = fract(floor(cell).xyx * vec3(.1031,.1030,.0973));
    seed += dot(seed, seed.yzx + 33.33);
    seed = fract((seed.xxy + seed.yzz) * seed.zyx);
    float age = fract(time * 1.9 + seed.z);
    vec2 point = fract(cell) - (.23 + seed.xy * .54);
    ring = (1.0 - smoothstep(.012, .054, abs(length(point) - age * .45)))
      * (1.0 - smoothstep(.04, .26, age)) * film;
  }
`

/** Single Phaser shader pass. Light uniforms are deliberately fixed and
 * expanded at compile time: no WebGL uniform-array indexing restrictions. */
function wetRoadUniforms(lightCount: number, scenery: boolean): string {
  const lights = Array.from({ length: lightCount }, (_, i) => `uniform vec4 light${i};`).join('\n')
  return `
precision highp float;
varying vec2 outTexCoord;
uniform sampler2D roadMask;
uniform sampler2D roadNormals;
${scenery ? 'uniform sampler2D sceneryReflection;' : ''}
uniform vec2 worldOrigin;
uniform vec2 worldExtent;
uniform vec2 viewAxis;
uniform float time;
uniform float wetness;
uniform float night;
uniform float flash;
${lights}

`
}

export function wetRoadFragment(high: boolean, lightCount: number, scenery = false, environment: TrackEnvironmentId = 'grass'): string {
  const day = DAY_WET_ROAD[environment]
  const contributions = Array.from({ length: lightCount }, (_, i) => `reflections += reflection(light${i}, world, n);`).join('\n')
  return `${wetRoadUniforms(lightCount, scenery)}${reflectionFunctions}void main() {
  vec4 mask = texture2D(roadMask, outTexCoord);
  if (mask.a < .01) { gl_FragColor = vec4(0.0); return; }
  float finish = mask.b / mask.a;
  if (finish < .80) {
    // Soft wet pile / soil at the verge, damp dirt and a paler glaze on ice.
    float dirt = smoothstep(.10, .28, finish);
    float ice = smoothstep(.38, .61, finish);
    vec3 tint = mix(${day.verge}, ${day.verge} * 1.45, dirt);
    tint = mix(tint, vec3(.35,.48,.58), ice);
    float damp = mix(${day.shade}, .26, max(dirt, ice)) * mask.a * wetness;
    gl_FragColor = vec4(tint * damp, damp);
    return;
  }
  // Phaser's shader UV origin is bottom-left; track and light positions are top-left.
  // Keep the sampler UV unchanged: Phaser already orients uploaded CanvasTextures.
  vec2 worldUV = vec2(outTexCoord.x, 1.0 - outTexCoord.y);
  vec2 world = worldOrigin + worldUV * worldExtent;
  vec2 tile = fract(world / vec2(52.0, 96.0));
  // The bundled road atlas is street/dirt/ice, each 256x256.
  vec2 uv = vec2((tile.x * 255.0 + .5) / 768.0, (tile.y * 255.0 + .5) / 256.0);
  vec3 normalSample = texture2D(roadNormals, uv).rgb * 2.0 - 1.0;
  vec2 tangent = normalize(mask.rg / max(mask.a, .01) * 2.0 - 1.0 + vec2(.0001));
  vec2 crossRoad = vec2(-tangent.y, tangent.x);
  vec2 micro = crossRoad * normalSample.x + tangent * normalSample.y;
  // Shared world-space basin for the reflected scenery and wheel contact.
  ${puddleBasinGLSL}
  ${daylightAsphalt(day.sky)}
  vec3 n = normalize(vec3(micro * mix(.46, .19, pool), 1.0));
  float ring = 0.0;
  ${high ? `
  vec2 cell = floor(world / 13.0);
  float seed = hash(cell);
  vec2 offset = vec2(hash(cell + 7.0), hash(cell + 13.0)) * .4 + .3;
  float age = fract(time * 1.6 + seed);
  vec2 rel = fract(world / 13.0) - offset;
  float distanceToDrop = length(rel);
  ring = (1.0 - smoothstep(.018, .07, abs(distanceToDrop - age * .47))) * (1.0 - age);
  n = normalize(n + vec3(normalize(rel + vec2(.0001)) * ring * .15, 0.0));
  ` : mediumRainImpacts}
  vec3 reflections = vec3(0.0);
  ${contributions}
  float skyBand = .5 + .5 * sin(world.x * .009 + world.y * .014 + n.x * 12.0);
  vec3 sky = mix(vec3(.17,.24,.31), vec3(.35,.47,.61), skyBand) * .46;
  // Preserve dry-road detail away from lights, but let illuminated wet patches
  // carry stronger contrast rather than dimming all highlights equally.
  float lightEnergy = clamp(max(max(reflections.r, reflections.g), reflections.b), 0.0, 1.0);
  vec3 reflectedBase = mix(dayReflection, mix(sky * .22, sky * 1.45, puddle), night);
  float sceneryWeight = 0.0;
  ${scenery ? `
  // Reflect actual surroundings in irregular pools, not over the whole road.
  vec2 scale = ${day.distortion};
  vec2 dayOffset = crossRoad * dot(n.xy, crossRoad) * scale.x + tangent * dot(n.xy, tangent) * scale.y;
  vec2 reflectionOffset = mix(dayOffset, n.xy * 9.0, night);
  vec2 reflectionUV = outTexCoord + vec2(reflectionOffset.x, -reflectionOffset.y) / worldExtent;
  vec4 objectReflection = texture2D(sceneryReflection, reflectionUV);
  sceneryWeight = puddle * objectReflection.a * mix(${day.mirror}, .60, night);
  vec3 objectColor = objectReflection.rgb / max(objectReflection.a, .01);
  reflectedBase = mix(reflectedBase, objectColor, sceneryWeight);
  ` : ''}
  vec3 wetColor = reflectedBase + reflections * 1.28 + vec3(.60,.79,1.0) * flash * (.20 + pool * .40);
  wetColor += vec3(.58,.75,.90) * ring * ${high ? '.10' : '.62'};
  float coverage = mix(.36 + film * .13 + skyGlint * .27, .23 + puddle * .59, night);
  float alpha = mask.a * wetness * min(1.0, coverage + lightEnergy * .25 + sceneryWeight * mix(.32, .12, night));
  gl_FragColor = vec4(clamp(wetColor, 0.0, 1.0) * alpha, alpha);
}`;
}
