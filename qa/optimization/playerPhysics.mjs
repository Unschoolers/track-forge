/** Load garage support only for trials that request it. Matched baselines may
 * predate the feature, but a requested tuning must always resolve or fail. */
export function createPlayerPhysicsResolver(loadModule, perturbPlayerPhysics) {
  let garageModule
  return async task => {
    if (task.playerTuning) {
      garageModule ??= loadModule('/src/domain/race/playerTuning.ts')
      const { resolvePlayerTuning } = await garageModule
      return resolvePlayerTuning(task.car, task.playerTuning)
    }
    const perturbation = task.playerPerturbation
    return perturbation
      ? perturbPlayerPhysics(task.car, perturbation.attribute, perturbation.delta)
      : undefined
  }
}
