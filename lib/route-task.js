/**
 * `route_task` tool: Jev picks the delegation route, then this tool starts that
 * subagent itself.
 *
 * This is the "Jev decides which subagent" entry point. The lead model decides
 * *that* a task should be delegated and calls this tool with the task text; the
 * Jev decision model picks `light` or `deep`; the tool then spawns the matching
 * pinned route in one step, so the choice cannot drift from the spawn.
 *
 * It is not a chat route and it never replaces the lead model: Jev classifies,
 * the pinned subagent does the work, and the lead reports the result.
 *
 * @module dsh-subagent-routing/route-task
 */

import { askJev } from './jev.js'
import routes from './routes.cjs'

export const name = 'tool-route-task'
export const inject = ['tools']

/** Route criteria shown to Jev; the keys are the option names. */
const CRITERIA = {
  inline: 'One or two cheap steps in the current conversation: a greeting, a factual answer, a short '
    + 'explanation, one command whose output is a few lines, or a small edit the lead can already see. '
    + 'Delegating these pays a fixed child-startup cost larger than the work itself.',
  light: 'Mechanical but token-heavy work that needs little judgement: reading many files, mapping a '
    + 'folder, bulk renames or formatting, summarizing long output, repetitive checks, running a test '
    + 'suite, or a single web lookup whose result is long.',
  deep: 'Reasoning, code logic, refactoring, architecture, debugging, multi-file design, or anything '
    + 'where a wrong cheap answer would cost more than the tokens saved.',
}

const DESCRIPTION =
  'Decide how a task should be handled and act on that decision. The Jev decision model picks one of three '
  + 'outcomes: `inline` (do it yourself here), `light` (mechanical but token-heavy work on the cheap route), '
  + 'or `deep` (reasoning-heavy work on the strong route). For `light` and `deep` this tool starts the '
  + 'subagent itself and returns its name; for `inline` it starts nothing and you continue in this conversation. '
  + 'Use it when you are unsure whether delegating is worth it. Trivial one-step work is cheaper inline, '
  + 'because every subagent pays a fixed startup cost.'

const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  required: ['task', 'description'],
  properties: {
    task: {
      type: 'string',
      description: 'The complete prompt for the subagent: the work to do, with the facts it needs. '
        + 'It does not see this conversation.',
    },
    description: {
      type: 'string',
      description: 'A short (3-5 word) description of the delegated task, for display. '
        + "Use the language of the user's current request.",
    },
    context: {
      type: 'string',
      description: 'Optional extra facts that should drive the route choice, such as constraints, '
        + 'risk, or an excerpt of the request. Not sent to the subagent.',
    },
    name: {
      type: 'string',
      description: 'Optional short name for the subagent: lower-case letters, digits, and hyphens, '
        + 'starting with a letter, at most 32 characters; `lead` is reserved.',
    },
    cwd: {
      type: 'string',
      description: 'Initial child working directory. Relative paths use your current directory; '
        + 'omitted inherits it.',
    },
  },
}

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'route', 'confidence', 'uncertain'],
  properties: {
    kind: { type: 'string' },
    name: { type: 'string' },
    route: { type: 'string' },
    provider: { type: 'string' },
    model: { type: 'string' },
    confidence: { type: 'number' },
    uncertain: { type: 'boolean' },
  },
}

/**
 * Cheap situation summary for Jev: the task text plus optional context, capped
 * so one long task cannot turn the classifier call into a slow one.
 */
const STATE_TASK_CHARS = 4000

/**
 * Resolve the Jev API key from DSH credentials, then the process environment.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string} ref - environment-variable name of the credential.
 * @returns {Promise<string | undefined>} the secret, when available.
 */
async function resolveKey(ctx, ref) {
  try {
    const credentials = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
    const hit = credentials === undefined ? undefined : await credentials.resolve(ref)
    if (hit?.value) return hit.value
  } catch {
    // Fall through to the process environment.
  }
  const fromEnv = process.env[ref]
  return typeof fromEnv === 'string' && fromEnv !== '' ? fromEnv : undefined
}

/**
 * Ask Jev across the configured routes, in order.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {Array<object>} providers - ordered Jev routes.
 * @param {string} state - situation text.
 * @param {AbortSignal | undefined} signal - caller cancellation.
 * @returns {Promise<{ provider: string, model: string, choice: string, confidence: number, probabilities: Record<string, number> }>}
 */
export async function askRoute(ctx, providers, state, signal) {
  const failures = []
  const question = { instructions: 'Which delegation route should run this task?', criteria: CRITERIA }
  for (const provider of providers) {
    const apiKey = await resolveKey(ctx, provider.apiKeyEnv)
    if (apiKey === undefined) {
      failures.push(`${provider.id}: ${provider.apiKeyEnv} is not set`)
      continue
    }
    try {
      const answer = await askJev({ provider, apiKey, state, question, signal })
      if (!Object.hasOwn(CRITERIA, answer.choice)) {
        failures.push(`${provider.id}: returned unknown route ${JSON.stringify(answer.choice)}`)
        continue
      }
      return { provider: provider.id, model: provider.model, ...answer }
    } catch (error) {
      failures.push(String(error?.message ?? error))
    }
  }
  throw new Error('route_task: Jev could not decide (' + failures.join('; ') + '). '
    + 'Delegate with subagent_light or subagent_deep explicitly, or answer without delegating.')
}

/**
 * Turn one Jev answer into a route and an uncertainty flag.
 *
 * The safe fallback is deliberate: when Jev is unsure, `inline` wins. The lead
 * model is the strong orchestrator, so answering in place never loses
 * capability, while a wrong delegation pays child startup twice — once here and
 * once to redo the work on the right route.
 * @param {{ choice: string, confidence: number }} answer - Jev answer.
 * @param {number} gate - minimum confidence for a confident pick.
 * @returns {{ route: 'inline' | 'light' | 'deep', uncertain: boolean }} the effective route.
 */
export function pickRoute(answer, gate) {
  const uncertain = !(answer.confidence >= gate)
  if (uncertain) return { route: 'inline', uncertain: true }
  const route = answer.choice === 'light' || answer.choice === 'deep' ? answer.choice : 'inline'
  return { route, uncertain: false }
}

/**
 * Register the `route_task` tool.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ providers?: Array<object>, routes?: Record<string, object>, presets?: Record<string, string>, minConfidence?: number, subagentProvider?: string } | undefined} config - Jev routes, pinned delegation routes, per-route worker presets, gate, and backend name.
 * @returns {void}
 */
export function apply(ctx, config) {
  const providers = Array.isArray(config?.providers) && config.providers.length > 0
    ? config.providers
    : routes.DEFAULT_ROUTES.decide.providers
  const pinned = config?.routes !== undefined && config.routes !== null ? config.routes : routes.DEFAULT_ROUTES
  const gate = typeof config?.minConfidence === 'number' && config.minConfidence > 0
    ? config.minConfidence
    : 0.6
  const backend = typeof config?.subagentProvider === 'string' && config.subagentProvider !== ''
    ? config.subagentProvider
    : 'spawn'
  const presets = config?.presets !== undefined && config.presets !== null ? config.presets : {}

  ctx.tools.register({
    name: 'route_task',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => {
        const confidence = `${(value.confidence * 100).toFixed(0)}%`
        const tail = value.uncertain ? ', uncertain' : ''
        if (value.route === 'inline') {
          return [{
            type: 'text',
            text: `Jev chose inline (confidence ${confidence}${tail}): do this yourself in this conversation.`,
          }]
        }
        return [{
          type: 'text',
          text: `Jev routed this task to ${value.route} (confidence ${confidence}${tail}) and started subagent `
            + `${value.name} on ${value.provider}/${value.model}.`,
        }]
      },
    },
    async execute(args, exec) {
      const task = String(args.task ?? '').trim()
      if (task === '') throw new Error('route_task: `task` must be a non-empty string')
      const label = String(args.description ?? '').trim()
      if (label === '') throw new Error('route_task: `description` must be a non-empty string')

      const context = typeof args.context === 'string' && args.context.trim() !== ''
        ? args.context.trim()
        : undefined
      const state = context === undefined
        ? `task:\n${task.slice(0, STATE_TASK_CHARS)}`
        : `task:\n${task.slice(0, STATE_TASK_CHARS)}\n\nextra context:\n${context.slice(0, STATE_TASK_CHARS)}`

      const answer = await askRoute(ctx, providers, state, exec?.signal)
      const { route, uncertain } = pickRoute(answer, gate)
      if (route === 'inline') {
        return { kind: 'inline', route, confidence: answer.confidence, uncertain }
      }

      const subagents = typeof ctx.get === 'function' ? ctx.get('subagents') : undefined
      if (subagents === undefined) {
        throw new Error('route_task: the subagents service is unavailable in this session')
      }
      const target = pinned[route]
      if (target === undefined || typeof target !== 'object') {
        throw new Error(`route_task: no pinned route configured for ${JSON.stringify(route)}`)
      }

      const maxDepth = typeof subagents.resolveMaxDepth === 'function'
        ? subagents.resolveMaxDepth()
        : undefined
      const preset = typeof presets[route] === 'string' && presets[route] !== '' ? presets[route] : undefined
      const started = await subagents.startActivation({
        provider: backend,
        label,
        ...args.name === undefined ? {} : { name: String(args.name) },
        ...args.cwd === undefined ? {} : { cwd: String(args.cwd) },
        ...preset === undefined ? {} : { agentPreset: preset },
        prompt: [{ type: 'text', text: task }],
        parent: exec.agent,
        agentOptions: {
          provider: target.provider,
          model: target.model,
          ...target.reasoningEffort === undefined ? {} : { reasoningEffort: target.reasoningEffort },
        },
        ...maxDepth === undefined ? {} : { maxDepth },
        signal: exec.signal,
        delivery: 'parent',
      })

      return {
        kind: 'activation',
        name: started.name,
        route,
        provider: target.provider,
        model: target.model,
        confidence: answer.confidence,
        uncertain,
      }
    },
  })
}
