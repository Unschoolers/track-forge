import { SimulationPool } from './pool.mjs'

const CHUNK_SIZE = 32

export async function withDriftPool(workers, run) {
  const pool = new SimulationPool({ workers, workerUrl: new URL('./driftSweepWorker.mjs', import.meta.url) })
  await pool.start()
  try {
    return await run(pool)
  } finally {
    await pool.close()
  }
}

export async function measurePanel(pool, layout, car, panel, builds) {
  const tasks = []
  for (let i = 0; i < builds.length; i += CHUNK_SIZE) {
    tasks.push(pool.submit({ layout, car, panel, builds: builds.slice(i, i + CHUNK_SIZE) }))
  }
  return (await Promise.all(tasks)).flat()
}
