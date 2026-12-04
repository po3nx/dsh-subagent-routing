/**
 * `decide` tool: one typed choice from the Jev decision model.
 *
 * The model sees a small, deterministic surface (a question, 2–8 options with
 * criteria, and optional context); the plugin tries the configured System One
 * routes in order and returns the chosen option with its calibrated
 * confidence and per-option probabilities. It never generates prose, so it is
 * not a chat route and cannot replace a subagent for open-ended work.
 *
 * The plugin deliberately imports only Node built-ins and local modules: DSH
 * bundles installed from a workspace link cannot resolve `@deepseek-ai/*`
 * packages from the profile, so the tool definition is built as a plain
 * `ToolDefinition` object (the registry accepts one directly).
 *
 * @module dsh-subagent-routing
 */

import { askJev } from './jev.js'

export const name = 'tool-decide'
export const inject = ['tools']

/**
 * Default routes, in fallback order. Both speak the same System One protocol;
 * `opencode-go` reuses the profile's existing gateway key, and `typesafe` is
 * the vendor's own endpoint.
 */
const DEFAULT_PROVIDERS = [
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
]

const DESCRIPTION =
  'Ask the Jev decision model for one typed choice among explicit options. Use it for decisions where a '
  + 'calibrated pick matters more than prose: which approach, API, library, file, or module to use; '
  + 'include-vs-exclude; risk or severity verdicts; which of several candidate fixes to apply. '
  + 'Put the situation in `context` and 2–8 `options`, each with a short criterion description. '
  + 'The answer carries a confidence and per-option probabilities; a confidence below the gate means '
  + 'undecided, so reason it out yourself or ask the user. Do not use it for open-ended reasoning, '
  + 'summarizing, or code generation.'

const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  required: ['question', 'options'],
  properties: {
    question: {
      type: 'string',
      description: 'The single decision to make, phrased as a question.',
    },
    context: {
      type: 'string',
      description: 'Facts that should drive the decision: constraints, excerpts, requirements, risks.',
    },
    options: {
      type: 'array',
      description: 'The candidate answers, 2–8 entries.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'description'],
        properties: {
          name: { type: 'string', description: 'Short option id returned in the result.' },
          description: { type: 'string', description: 'What picking this option means or when it is right.' },
        },
      },
    },
  },
}

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['choice', 'confidence', 'uncertain', 'provider', 'model', 'candidates'],
  properties: {
    choice: { type: 'string' },
    confidence: { type: 'number' },
    uncertain: { type: 'boolean' },
    provider: { type: 'string' },
    model: { type: 'string' },
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'probability'],
        properties: {
          name: { type: 'string' },
          probability: { type: 'number' },
        },
      },
    },
  },
}

/**
 * Resolve one route key without caching across calls: a changed credential
 * reaches the next call, and an unset key only disables that route.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string} ref - credential reference (environment-variable name).
 * @returns {Promise<string | undefined>} the secret value, when available.
 */
async function resolveKey(ctx, ref) {
  try {
    const credentials = ctx.get('credentials')
    const hit = credentials === undefined ? undefined : await credentials.resolve(ref)
    if (hit?.value) return hit.value
  } catch {
    // Fall through to the process environment.
  }
  const fromEnv = process.env[ref]
  return typeof fromEnv === 'string' && fromEnv !== '' ? fromEnv : undefined
}

/**
 * Ask one question across the configured routes.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {Array<{ id: string, baseUrl: string, model: string, apiKeyEnv: string, timeoutMs?: number }>} providers - ordered routes.
 * @param {string} state - situation text.
 * @param {{ instructions: string, criteria: Record<string, string> }} question - one choice question.
 * @param {AbortSignal | undefined} signal - caller cancellation.
 * @returns {Promise<{ provider: string, model: string, choice: string, confidence: number, probabilities: Record<string, number> }>}
 */
async function decide(ctx, providers, state, question, signal) {
  const failures = []
  for (const provider of providers) {
    const apiKey = await resolveKey(ctx, provider.apiKeyEnv)
    if (apiKey === undefined) {
      failures.push(`${provider.id}: ${provider.apiKeyEnv} is not set`)
      continue
    }
    try {
      const answer = await askJev({ provider, apiKey, state, question, signal })
      if (!Object.hasOwn(question.criteria, answer.choice)) {
        failures.push(`${provider.id}: returned unknown option ${JSON.stringify(answer.choice)}`)
        continue
      }
      return { provider: provider.id, model: provider.model, ...answer }
    } catch (error) {
      failures.push(String(error?.message ?? error))
    }
  }
  throw new Error(`decide failed on every route: ${failures.join('; ')}`)
}

/**
 * Register the `decide` tool.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ providers?: Array<object>, minConfidence?: number } | undefined} config - deployment routes and gate.
 * @returns {void}
 */
export function apply(ctx, config) {
  const providers = Array.isArray(config?.providers) && config.providers.length > 0
    ? config.providers
    : DEFAULT_PROVIDERS
  const gate = typeof config?.minConfidence === 'number' && config.minConfidence > 0
    ? config.minConfidence
    : 0.6

  ctx.tools.register({
    name: 'decide',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => {
        const runnerUp = value.candidates[1]
        const tail = runnerUp
          ? ` Runner-up ${runnerUp.name} at ${(runnerUp.probability * 100).toFixed(0)}%.`
          : ''
        return [{
          type: 'text',
          text: `Jev chose ${value.choice} (confidence ${(value.confidence * 100).toFixed(0)}%`
            + `${value.uncertain ? ', uncertain' : ''}) via ${value.provider}/${value.model}.${tail}`,
        }]
      },
    },
    async execute(args, exec) {
      const seen = new Set()
      const criteria = {}
      for (const option of args.options ?? []) {
        const optionName = String(option?.name ?? '').trim()
        const optionDescription = String(option?.description ?? '').trim()
        if (optionName === '' || optionDescription === '') {
          throw new Error('decide: every option needs a non-empty name and description')
        }
        if (seen.has(optionName)) throw new Error(`decide: duplicate option ${JSON.stringify(optionName)}`)
        seen.add(optionName)
        criteria[optionName] = optionDescription
      }
      if (seen.size < 2) throw new Error('decide: provide at least two distinct options')

      const question = String(args.question ?? '').trim()
      if (question === '') throw new Error('decide: `question` must be a non-empty string')
      const context = typeof args.context === 'string' && args.context.trim() !== ''
        ? args.context.trim()
        : undefined
      const state = context === undefined
        ? `question: ${question}`
        : `question: ${question}\n\ncontext:\n${context}`

      const answer = await decide(ctx, providers, state, { instructions: question, criteria }, exec?.signal)
      return {
        choice: answer.choice,
        confidence: answer.confidence,
        uncertain: answer.confidence < gate,
        provider: answer.provider,
        model: answer.model,
        candidates: Object.entries(answer.probabilities)
          .map(([candidateName, probability]) => ({ name: candidateName, probability }))
          .sort((left, right) => right.probability - left.probability),
      }
    },
  })
}
