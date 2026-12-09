import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { describe, it } from 'node:test'

import { apply, askRoute, pickRoute } from '../lib/route-task.js'

const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

/** A fake plugin context that records tool registrations and spawns. */
function fakeContext() {
  const tools = []
  const activations = []
  const ctx = {
    tools: {
      register: (definition) => {
        tools.push(definition)
        return () => {}
      },
    },
    get: (name) => name === 'subagents'
      ? {
          resolveMaxDepth: () => 1,
          startActivation: async (spec) => {
            activations.push(spec)
            return { name: 'agent-1' }
          },
        }
      : undefined,
  }
  return { ctx, tools, activations }
}

/** Serve one Jev System One answer from a throwaway local server. */
async function withJev(choice, confidence, run) {
  const server = createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({
        answers: { decide: { type: 'choice', choice, confidence, probabilities: { [choice]: confidence } } },
      }))
    })
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address()
  process.env.DSH_TEST_JEV_KEY = 'test-key'
  try {
    await run(`http://127.0.0.1:${port}/systemone`)
  } finally {
    server.close()
  }
}

const TOOL = (() => {
  const { ctx, tools } = fakeContext()
  apply(ctx, { providers: [], routes: {}, presets: {} })
  return tools[0]
})()

const ROUTES = {
  light: { provider: 'opencode-go', model: 'gpt-6-luna', reasoningEffort: 'low' },
  deep: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' },
}

/** Register the tool against a fake context and return it with its spawn log. */
function mount(baseUrl) {
  const { ctx, tools, activations } = fakeContext()
  apply(ctx, {
    minConfidence: 0.6,
    providers: [{ id: 'test', baseUrl, model: 'jev', apiKeyEnv: 'DSH_TEST_JEV_KEY', timeoutMs: 2000 }],
    routes: ROUTES,
    presets: { light: 'worker-light' },
  })
  assert.equal(tools.length, 1)
  return { tool: tools[0], activations }
}

const EXEC = { agent: { id: 'parent' }, signal: undefined }

describe('pickRoute', () => {
  it('keeps a confident inline pick', () => {
    assert.deepEqual(pickRoute({ choice: 'inline', confidence: 0.92 }, 0.6), { route: 'inline', uncertain: false })
  })

  it('keeps a confident light pick', () => {
    assert.deepEqual(pickRoute({ choice: 'light', confidence: 0.81 }, 0.6), { route: 'light', uncertain: false })
  })

  it('keeps a confident deep pick', () => {
    assert.deepEqual(pickRoute({ choice: 'deep', confidence: 0.77 }, 0.6), { route: 'deep', uncertain: false })
  })

  it('falls back to inline when Jev is unsure, so a wrong delegation is not paid twice', () => {
    assert.deepEqual(pickRoute({ choice: 'light', confidence: 0.41 }, 0.6), { route: 'inline', uncertain: true })
    assert.deepEqual(pickRoute({ choice: 'deep', confidence: 0.59 }, 0.6), { route: 'inline', uncertain: true })
  })

  it('treats the gate itself as confident', () => {
    assert.deepEqual(pickRoute({ choice: 'light', confidence: 0.6 }, 0.6), { route: 'light', uncertain: false })
  })

  it('never returns an unknown route name', () => {
    assert.equal(pickRoute({ choice: 'something-else', confidence: 0.99 }, 0.6).route, 'inline')
  })
})

describe('route_task execution', () => {
  it('spawns nothing when Jev chooses inline', async () => {
    await withJev('inline', 0.9, async (baseUrl) => {
      const { tool, activations } = mount(baseUrl)
      const result = await tool.execute({ task: 'say hello', description: 'greet user' }, EXEC)
      assert.equal(result.kind, 'inline')
      assert.equal(activations.length, 0)
    })
  })

  it('spawns the light route on the lean worker preset', async () => {
    await withJev('light', 0.93, async (baseUrl) => {
      const { tool, activations } = mount(baseUrl)
      const result = await tool.execute({ task: 'map this folder', description: 'map folder' }, EXEC)
      assert.equal(result.kind, 'activation')
      assert.equal(result.route, 'light')
      assert.equal(activations.length, 1)
      assert.equal(activations[0].agentPreset, 'worker-light')
      assert.deepEqual(activations[0].agentOptions, ROUTES.light)
      assert.equal(activations[0].delivery, 'parent')
      assert.equal(activations[0].prompt[0].text, 'map this folder')
    })
  })

  it('spawns deep without pinning a preset, so hard work keeps the full toolset', async () => {
    await withJev('deep', 0.88, async (baseUrl) => {
      const { tool, activations } = mount(baseUrl)
      const result = await tool.execute({ task: 'refactor the parser', description: 'refactor parser' }, EXEC)
      assert.equal(result.route, 'deep')
      assert.equal(activations.length, 1)
      assert.equal(activations[0].agentPreset, undefined)
      assert.deepEqual(activations[0].agentOptions, ROUTES.deep)
    })
  })

  it('stays inline when Jev is uncertain instead of spawning a guess', async () => {
    await withJev('light', 0.2, async (baseUrl) => {
      const { tool, activations } = mount(baseUrl)
      const result = await tool.execute({ task: 'do something', description: 'do something' }, EXEC)
      assert.equal(result.kind, 'inline')
      assert.equal(result.uncertain, true)
      assert.equal(activations.length, 0)
    })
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

  it('mounts route_task inside the routed preset with Jev routes, pinned targets, and the lean preset', () => {
    assert.match(patch, /- id: tool-route-task\n\s+name: 'dsh-routed-subagents\/route-task'/)
    assert.match(patch, /routes:\n\s+light: !!js .*agentOptions\('light', baseUrl\)\n\s+deep: !!js .*agentOptions\('deep', baseUrl\)/)
    assert.match(patch, /providers: !!js .*decideProviders\(baseUrl\)/)
    assert.match(patch, /presets:\n\s+light: worker-light/)
  })

  it('defines the lean worker preset without delegation or goal tools', () => {
    assert.match(patch, /- id: preset-worker-light\n\s+name: '@deepseek-ai\/dsh-agent-preset'/)
    assert.match(patch, /id: worker-light\n\s+name: Worker \(light\)/)
    const worker = patch.slice(patch.indexOf('preset-worker-light'))
    assert.ok(!worker.includes('dsh-tool-subagent'), 'worker preset must not delegate')
    assert.ok(!worker.includes('dsh-command-goal'), 'worker preset must stay lean')
    assert.match(worker, /dsh-tool-bash/)
    assert.match(worker, /dsh-tool-fs-search/)
  })

  it('makes route_task mandatory before multi-step work in the delegation persona', () => {
    assert.match(patch, /Orchestrate; do not do multi-step work yourself\./)
    assert.match(patch, /Before you read more than one file, run more than one shell command, or change more than one place, call `route_task`/)
    assert.match(patch, /Answer inline only when the whole request is one step/)
  })

  it('tells the model in the tool description to call it before multi-file work', () => {
    assert.equal(TOOL.description.startsWith('Call this BEFORE multi-step or multi-file work'), true)
  })
})
