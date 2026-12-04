/**
 * Minimal TypeSafe System One (Jev) classifier client.
 *
 * Both backends speak the same wire protocol: `POST {baseUrl}` with
 * `{ state, model, questions }` and a JSON body of the form
 * `{ answers: { [questionId]: { type, choice, confidence, probabilities } } }`.
 * The only differences are the endpoint, the model id, and the API key.
 *
 * @module dsh-subagent-routing/jev
 */

/** @typedef {{ id: string, baseUrl: string, model: string, apiKeyEnv: string, timeoutMs?: number }} JevProvider */

/**
 * Ask one choice question.
 * @param {object} request
 * @param {JevProvider} request.provider - resolved route.
 * @param {string} request.apiKey - non-empty bearer key.
 * @param {string} request.state - free-form situation text the model judges.
 * @param {{ instructions: string, criteria: Record<string, string> }} request.question - one choice question.
 * @param {AbortSignal} [request.signal] - caller cancellation.
 * @returns {Promise<{ choice: string, confidence: number, probabilities: Record<string, number> }>}
 */
export async function askJev({ provider, apiKey, state, question, signal }) {
  if (!apiKey) throw new Error(`no API key for ${provider.id} (${provider.apiKeyEnv})`)
  const timeout = AbortSignal.timeout(provider.timeoutMs ?? 8000)
  const composed = signal ? AbortSignal.any([signal, timeout]) : timeout
  const body = {
    model: provider.model,
    state,
    questions: { decide: { type: 'choice', ...question } },
  }
  let response
  try {
    response = await fetch(provider.baseUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
        'x-title': 'dsh-subagent-routing',
      },
      body: JSON.stringify(body),
      signal: composed,
    })
  } catch (error) {
    throw new Error(`${provider.id}: request failed (${error?.message ?? error})`)
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`${provider.id}: HTTP ${response.status}${text ? ` — ${text.slice(0, 300)}` : ''}`)
  }
  const data = await response.json().catch(() => undefined)
  const answer = data?.answers?.decide
  if (!answer || typeof answer.choice !== 'string') {
    throw new Error(`${provider.id}: response has no choice answer`)
  }
  const probabilities = {}
  if (answer.probabilities && typeof answer.probabilities === 'object') {
    for (const [name, value] of Object.entries(answer.probabilities)) {
      if (typeof value === 'number' && Number.isFinite(value)) probabilities[name] = value
    }
  }
  return {
    choice: answer.choice,
    confidence: typeof answer.confidence === 'number' && Number.isFinite(answer.confidence)
      ? answer.confidence
      : 0,
    probabilities,
  }
}
