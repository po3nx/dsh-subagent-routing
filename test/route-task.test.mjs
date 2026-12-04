import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import { askRoute, pickRoute } from '../lib/route-task.js'

const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

describe('pickRoute', () => {
  it('keeps a confident light pick', () => {
    assert.deepEqual(pickRoute({ choice: 'light', confidence: 0.92 }, 0.6), { route: 'light', uncertain: false })
  })

  it('keeps a confident deep pick', () => {
    assert.deepEqual(pickRoute({ choice: 'deep', confidence: 0.81 }, 0.6), { route: 'deep', uncertain: false })
  })

  it('upgrades an uncertain light pick to deep instead of sending hard work to the cheap route', () => {
    assert.deepEqual(pickRoute({ choice: 'light', confidence: 0.41 }, 0.6), { route: 'deep', uncertain: true })
  })

  it('treats the gate itself as confident', () => {
    assert.deepEqual(pickRoute({ choice: 'light', confidence: 0.6 }, 0.6), { route: 'light', uncertain: false })
  })

  it('never returns an unknown route name', () => {
    assert.equal(pickRoute({ choice: 'something-else', confidence: 0.99 }, 0.6).route, 'deep')
  })
})

describe('askRoute', () => {
  it('reports every unusable Jev route instead of silently delegating', async () => {
    const ctx = { get: () => undefined }
    const providers = [{ id: 'test', baseUrl: 'https://example.invalid', model: 'jev', apiKeyEnv: 'DSH_ROUTE_TASK_TEST_MISSING_KEY' }]
    delete process.env.DSH_ROUTE_TASK_TEST_MISSING_KEY
    await assert.rejects(
      () => askRoute(ctx, providers, 'task: bump a version string'),
      /DSH_ROUTE_TASK_TEST_MISSING_KEY is not set.*subagent_light/s,
    )
  })
})

describe('bundle wiring', () => {
  it('exports the route-task module', () => {
    assert.equal(pkg.exports['./route-task'], './lib/route-task.js')
  })

  it('mounts route_task inside the routed preset with Jev routes and pinned targets', () => {
    assert.match(patch, /- id: tool-route-task\n\s+name: 'dsh-subagent-routing\/route-task'/)
    assert.match(patch, /routes:\n\s+light: !!js .*agentOptions\('light', baseUrl\)\n\s+deep: !!js .*agentOptions\('deep', baseUrl\)/)
    assert.match(patch, /providers: !!js .*decideProviders\(baseUrl\)/)
  })

  it('mentions route_task in the delegation persona', () => {
    assert.match(patch, /Use `route_task` when a task should be delegated/)
  })
})
