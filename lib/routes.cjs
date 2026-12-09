/**
 * Per-profile route configuration for the subagent-routing bundle.
 *
 * The bundle patch asks this module for the pinned routes, so a user can move
 * any route to another provider/model without editing the bundle:
 *
 *   ~/.dsh/profiles/<profile>/subagent-routes.json   (per profile, preferred)
 *   ~/.dsh/subagent-routes.json                      (shared by every profile)
 *
 * A route object replaces the matching defaults field by field, so a file may
 * set only `model`. A missing, unreadable, or malformed file keeps the shipped
 * defaults and prints one warning per path.
 *
 * This file is CommonJS on purpose: the Loader evaluates the patch's `!!js`
 * expressions with `require`, and loading a CommonJS module works on every
 * supported Node version, including ones without `require(esm)`.
 */
'use strict'

const { readFileSync, existsSync } = require('node:fs')
const { dirname, join, resolve: resolvePath } = require('node:path')
const { fileURLToPath } = require('node:url')
const { homedir } = require('node:os')

/** Shipped routes: `deep` and `light` feed the pinned delegation tools. */
const DEFAULT_ROUTES = {
  deep: {
    provider: 'opencode-go',
    model: 'deepseek-v4.1-flash',
    reasoningEffort: 'high',
  },
  light: {
    provider: 'opencode-go',
    model: 'gpt-6-luna',
    reasoningEffort: 'low',
  },
  decide: {
    providers: [
      {
        id: 'opencode-go',
        baseUrl: 'https://opencode.ai/inference/go/systemone/v1/systemone',
        model: 'jev-1.14',
        apiKeyEnv: 'OPENCODE_GO_API_KEY',
        timeoutMs: 8000,
      },
      {
        id: 'typesafe',
        baseUrl: 'https://api.typesafe.ai/v1/systemone',
        model: 'jev-latest',
        apiKeyEnv: 'TYPESAFE_API_KEY',
        timeoutMs: 8000,
      },
    ],
  },
}

/** Paths already reported, so one broken file warns once instead of per read. */
const warned = new Set()

/** Set once the resolved routes are printed, so a profile logs them a single time. */
let announced = false

/** Strip a `file:` URL or trailing separator from a profile path. */
function asPath(value) {
  if (typeof value !== 'string' || value === '') return undefined
  let plain
  try {
    plain = value.startsWith('file:') ? fileURLToPath(value) : value
  } catch {
    return undefined
  }
  return plain.replace(/[\\/]+$/, '') || undefined
}

/**
 * Locate the profile directory from the Loader's `baseUrl`.
 * The profile root config is `<profile>/cordis.yml`; a preset child may also
 * receive the directory itself.
 * @param {unknown} baseUrl - Loader base URL or path.
 * @returns {string | undefined} absolute profile directory.
 */
function profileDirOf(baseUrl) {
  const plain = asPath(baseUrl)
  if (plain === undefined) return undefined
  const candidates = /\.ya?ml$/i.test(plain) ? [dirname(plain)] : [plain, dirname(plain)]
  return candidates.find(candidate => existsSync(join(candidate, 'cordis.yml')))
}

/**
 * The route file to read, in precedence order.
 * @param {unknown} baseUrl - Loader base URL or path.
 * @returns {string | undefined} absolute path of the first existing file.
 */
function routeFile(baseUrl) {
  const candidates = []
  const profileDir = profileDirOf(baseUrl)
  if (profileDir !== undefined) candidates.push(join(profileDir, 'subagent-routes.json'))
  const home = process.env.DSH_HOME === undefined || process.env.DSH_HOME === ''
    ? join(homedir(), '.dsh')
    : resolvePath(process.env.DSH_HOME)
  candidates.push(join(home, 'subagent-routes.json'))
  return candidates.find(candidate => existsSync(candidate))
}

/** Warn once per path, never throw: a typo must not stop a preset from loading. */
function warnOnce(path, message) {
  if (warned.has(path)) return
  warned.add(path)
  console.warn(`[dsh-routed-subagents] ignoring ${path}: ${message}`)
}

/** Plain non-empty string. */
function isText(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * Read and merge the user's routes over the shipped defaults.
 * @param {unknown} baseUrl - Loader base URL or path.
 * @returns {{ deep: object, light: object, decide: { providers: object[] } }} merged routes.
 */
function loadRoutes(baseUrl) {
  const routes = mergedRoutes(baseUrl)
  announce(routes, routeFile(baseUrl))
  return routes
}

/**
 * Print the effective routes once per process, so an operator can see which
 * provider and model each pinned tool will use and where they came from.
 * @param {object} routes - merged routes.
 * @param {string | undefined} path - route file that was read, if any.
 * @returns {void}
 */
function announce(routes, path) {
  if (announced) return
  announced = true
  const route = name => `${routes[name].provider}/${routes[name].model}`
    + (routes[name].reasoningEffort === undefined ? '' : `(${routes[name].reasoningEffort})`)
  const decide = routes.decide.providers.map(provider => `${provider.id}/${provider.model}`).join(' > ')
  console.log(`[dsh-routed-subagents] light=${route('light')} deep=${route('deep')} decide=${decide}`
    + ` source=${path === undefined ? 'defaults' : path}`)
}

/**
 * Merge the route file over the defaults without announcing it.
 * @param {unknown} baseUrl - Loader base URL or path.
 * @returns {{ deep: object, light: object, decide: { providers: object[] } }} merged routes.
 */
function mergedRoutes(baseUrl) {
  const path = routeFile(baseUrl)
  if (path === undefined) return copyDefaults()
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    warnOnce(path, `not valid JSON (${error && error.message ? error.message : error})`)
    return copyDefaults()
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    warnOnce(path, 'expected a JSON object')
    return copyDefaults()
  }
  const routes = copyDefaults()
  for (const name of ['deep', 'light']) {
    const override = parsed[name]
    if (override === undefined) continue
    if (override === null || typeof override !== 'object' || Array.isArray(override)) {
      warnOnce(path, `"${name}" must be an object`)
      continue
    }
    for (const field of ['provider', 'model', 'reasoningEffort']) {
      if (override[field] === undefined) continue
      if (!isText(override[field])) {
        warnOnce(path, `"${name}.${field}" must be a non-empty string`)
        continue
      }
      routes[name][field] = override[field]
    }
  }
  const decide = parsed.decide
  if (decide !== undefined) {
    if (decide === null || typeof decide !== 'object' || Array.isArray(decide)) {
      warnOnce(path, '"decide" must be an object')
    } else if (decide.providers !== undefined) {
      const list = decide.providers
      if (!Array.isArray(list) || list.length === 0) {
        warnOnce(path, '"decide.providers" must be a non-empty array')
      } else {
        const providers = []
        for (const [index, provider] of list.entries()) {
          if (provider === null || typeof provider !== 'object' || Array.isArray(provider)) {
            warnOnce(path, `"decide.providers[${index}]" must be an object`)
            continue
          }
          const missing = ['id', 'baseUrl', 'model', 'apiKeyEnv'].find(field => !isText(provider[field]))
          if (missing !== undefined) {
            warnOnce(path, `"decide.providers[${index}].${missing}" must be a non-empty string`)
            continue
          }
          providers.push({
            id: provider.id,
            baseUrl: provider.baseUrl,
            model: provider.model,
            apiKeyEnv: provider.apiKeyEnv,
            ...typeof provider.timeoutMs === 'number' && provider.timeoutMs > 0
              ? { timeoutMs: provider.timeoutMs }
              : {},
          })
        }
        if (providers.length > 0) routes.decide.providers = providers
      }
    }
  }
  return routes
}

/** A detached copy so callers cannot mutate the shipped defaults. */
function copyDefaults() {
  return JSON.parse(JSON.stringify(DEFAULT_ROUTES))
}

/**
 * `agentOptions` for one pinned delegation tool, read by the bundle patch.
 * @param {'deep' | 'light'} name - route name.
 * @param {unknown} baseUrl - Loader base URL, supplied by the patch expression.
 * @returns {{ provider: string, model: string, reasoningEffort?: string }} tool options.
 */
function agentOptions(name, baseUrl) {
  const route = loadRoutes(baseUrl)[name]
  if (route === undefined) throw new Error(`dsh-routed-subagents: unknown route ${JSON.stringify(name)}`)
  return {
    provider: route.provider,
    model: route.model,
    ...route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort },
  }
}

/**
 * Ordered Jev routes for the `decide` tool, read by the bundle patch.
 * @param {unknown} baseUrl - Loader base URL, supplied by the patch expression.
 * @returns {object[]} provider routes.
 */
function decideProviders(baseUrl) {
  return loadRoutes(baseUrl).decide.providers
}

module.exports = { DEFAULT_ROUTES, agentOptions, decideProviders, loadRoutes, profileDirOf, routeFile }
