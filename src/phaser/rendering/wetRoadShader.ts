/** Single Phaser shader pass. Light uniforms are deliberately fixed and
 * expanded at compile time: no WebGL uniform-array indexing restrictions. */
export function wetRoadFragment(high: boolean, lightCount: number, scenery = false): string {
  const lights = Array.from({ length: lightCount }, (_, i) => 'uniform vec4 light' + i + ';').join('\n')
  const contributions = Array.from({ length: lightCount }, (_, i) => 'reflections += reflection(light' + i + ', world, n);').join('\n')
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

float hash(vec2 p) {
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

void main() {
  vec4 mask = texture2D(roadMask, outTexCoord);
  if (mask.a < .01) { gl_FragColor = vec4(0.0); return; }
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
  // World-anchored irregular pools with a distinct shoreline, not broad bands.
  float basin = .52 + .28 * sin(world.x * .021 + sin(world.y * .035))
    + .20 * cos(world.y * .041 - world.x * .017);
  float pool = smoothstep(.42, .64, basin);
  float puddle = smoothstep(.52, .67, basin);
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
  ` : ''}
  vec3 reflections = vec3(0.0);
  ${contributions}
  float skyBand = .5 + .5 * sin(world.x * .009 + world.y * .014 + n.x * 12.0);
  vec3 sky = mix(vec3(.17,.24,.31), vec3(.35,.47,.61), skyBand);
  sky *= mix(1.0, .46, night);
  // Preserve dry-road detail away from lights, but let illuminated wet patches
  // carry stronger contrast rather than dimming all highlights equally.
  float lightEnergy = clamp(max(max(reflections.r, reflections.g), reflections.b), 0.0, 1.0);
  // Dark wet asphalt between pools; a brighter sky mirror inside them.
  vec3 reflectedBase = mix(sky * .22, sky * mix(1.08, 1.75, night), puddle);
  float sceneryWeight = 0.0;
  ${scenery ? `
  // Reflect actual surroundings in irregular pools, not over the whole road.
  vec2 reflectionUV = outTexCoord + vec2(n.x, -n.y) * 5.0 / worldExtent;
  vec4 objectReflection = texture2D(sceneryReflection, reflectionUV);
  sceneryWeight = puddle * objectReflection.a;
  vec3 objectColor = objectReflection.rgb / max(objectReflection.a, .01);
  reflectedBase = mix(reflectedBase, objectColor, sceneryWeight);
  ` : ''}
  vec3 wetColor = reflectedBase + reflections * 1.28 + vec3(.60,.79,1.0) * flash * (.20 + pool * .40);
  wetColor += vec3(.58,.75,.90) * ring * .10;
  float alpha = mask.a * wetness * min(1.0, .23 + puddle * .72 + lightEnergy * .25 + sceneryWeight * .15);
  gl_FragColor = vec4(clamp(wetColor, 0.0, 1.0) * alpha, alpha);
}`;
}
