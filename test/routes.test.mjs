import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const routes = require('../lib/routes.cjs')

/** A throwaway profile directory with a `cordis.yml`. */
function makeProfile() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-routing-test-'))
  writeFileSync(join(dir, 'cordis.yml'), '[]\n')
  return dir
}

/** Point DSH_HOME somewhere empty so the shared fallback file cannot leak in. */
const home = mkdtempSync(join(tmpdir(), 'dsh-routing-home-'))
process.env.DSH_HOME = home

after(() => {
  rmSync(home, { recursive: true, force: true })
})

describe('profileDirOf', () => {
  it('reads a file URL with a trailing slash', () => {
    const dir = makeProfile()
    assert.equal(routes.profileDirOf(`file://${dir}/`), dir)
    rmSync(dir, { recursive: true, force: true })
  })

  it('reads the profile root config path', () => {
    const dir = makeProfile()
    assert.equal(routes.profileDirOf(join(dir, 'cordis.yml')), dir)
    rmSync(dir, { recursive: true, force: true })
  })

  it('returns undefined away from a profile', () => {
    assert.equal(routes.profileDirOf('/definitely/not/a/profile'), undefined)
  })
})

describe('loadRoutes', () => {
  it('returns the shipped defaults without a file', () => {
    const dir = makeProfile()
    const loaded = routes.loadRoutes(`file://${dir}/`)
    assert.deepEqual(loaded.deep, { provider: 'opencode-go', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' })
    assert.deepEqual(loaded.light, { provider: 'opencode-go', model: 'gpt-6-luna', reasoningEffort: 'low' })
    assert.equal(loaded.decide.providers.length, 2)
    rmSync(dir, { recursive: true, force: true })
  })

  it('merges one field and keeps the rest', () => {
    const dir = makeProfile()
    writeFileSync(join(dir, 'subagent-routes.json'), JSON.stringify({ light: { model: 'gpt-6-mini' } }))
    const loaded = routes.loadRoutes(`file://${dir}/`)
    assert.deepEqual(loaded.light, { provider: 'opencode-go', model: 'gpt-6-mini', reasoningEffort: 'low' })
    rmSync(dir, { recursive: true, force: true })
  })

  it('moves a route to another provider', () => {
    const dir = makeProfile()
    writeFileSync(join(dir, 'subagent-routes.json'), JSON.stringify({
      deep: { provider: 'openai', model: 'gpt-6-luna', reasoningEffort: 'medium' },
    }))
    assert.deepEqual(routes.agentOptions('deep', `file://${dir}/`), {
      provider: 'openai', model: 'gpt-6-luna', reasoningEffort: 'medium',
    })
    rmSync(dir, { recursive: true, force: true })
  })

  it('falls back to the defaults for malformed JSON', () => {
    const dir = makeProfile()
    writeFileSync(join(dir, 'subagent-routes.json'), '{ nope')
    const warn = console.warn
    const seen = []
    console.warn = message => seen.push(message)
    try {
      assert.deepEqual(routes.loadRoutes(`file://${dir}/`).light, routes.DEFAULT_ROUTES.light)
    } finally {
      console.warn = warn
    }
    assert.equal(seen.length, 1)
    assert.match(seen[0], /not valid JSON/)
    rmSync(dir, { recursive: true, force: true })
  })

  it('ignores an invalid field instead of failing', () => {
    const dir = makeProfile()
    writeFileSync(join(dir, 'subagent-routes.json'), JSON.stringify({ light: { model: 42 } }))
    const warn = console.warn
    console.warn = () => {}
    try {
      assert.equal(routes.loadRoutes(`file://${dir}/`).light.model, 'gpt-6-luna')
    } finally {
      console.warn = warn
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('replaces the Jev routes', () => {
    const dir = makeProfile()
    writeFileSync(join(dir, 'subagent-routes.json'), JSON.stringify({
      decide: {
        providers: [{
          id: 'local',
          baseUrl: 'http://127.0.0.1:8080/v1/systemone',
          model: 'jev-local',
          apiKeyEnv: 'LOCAL_KEY',
          timeoutMs: 2000,
        }],
      },
    }))
    const loaded = routes.loadRoutes(`file://${dir}/`)
    assert.deepEqual(loaded.decide.providers, [{
      id: 'local', baseUrl: 'http://127.0.0.1:8080/v1/systemone', model: 'jev-local', apiKeyEnv: 'LOCAL_KEY', timeoutMs: 2000,
    }])
    rmSync(dir, { recursive: true, force: true })
  })

  it('drops a Jev route with a missing field', () => {
    const dir = makeProfile()
    writeFileSync(join(dir, 'subagent-routes.json'), JSON.stringify({
      decide: { providers: [{ id: 'local', model: 'jev-local', apiKeyEnv: 'LOCAL_KEY' }] },
    }))
    const warn = console.warn
    console.warn = () => {}
    try {
      assert.equal(routes.loadRoutes(`file://${dir}/`).decide.providers.length, 2)
    } finally {
      console.warn = warn
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('falls back to the shared DSH_HOME file', () => {
    writeFileSync(join(home, 'subagent-routes.json'), JSON.stringify({ deep: { model: 'shared-model' } }))
    assert.equal(routes.decideProviders('/definitely/not/a/profile').length, 2)
    assert.equal(routes.loadRoutes('/definitely/not/a/profile').deep.model, 'shared-model')
    rmSync(join(home, 'subagent-routes.json'))
  })
})
