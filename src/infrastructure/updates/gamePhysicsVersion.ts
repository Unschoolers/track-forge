const physicsVersionPattern = /^[a-f0-9]{64}$/

export function readGamePhysicsVersion(): string | undefined {
  const version: unknown = import.meta.env.VITE_TRACKFORGE_PHYSICS_VERSION
  return typeof version === 'string' && physicsVersionPattern.test(version) ? version : undefined
}
