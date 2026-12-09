// Regenerates cordis.patch.yml from the installed standard preset so the
// routed preset starts as an exact copy and only adds routing on top.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const install = process.env.DSH_INSTALL_DIR
if (!install) throw new Error('DSH_INSTALL_DIR is not set')
const standardPath = join(install, 'node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml')
const source = readFileSync(standardPath, 'utf8')

const body = source
  .split('\n')
  .filter(line => !line.startsWith('#'))
  .join('\n')
  .trimStart()

const PERSONA_OLD = `          - id: persona
            name: '@deepseek-ai/dsh-persona'
            config:
              prefix: You are a coding agent powered by the {{model}} model.`

const PERSONA_NEW = `          - id: persona
            name: '@deepseek-ai/dsh-persona'
            config:
              prefix: |
                You are a coding agent powered by the {{model}} model.
                Orchestrate; do not do multi-step work yourself.
                Before you read more than one file, run more than one shell command, or change more than one place, call \`route_task\` with the complete task text. Jev decides whether the work is worth delegating at all (\`inline\`), belongs on the cheap mechanical route (\`light\`), or needs the strong reasoning route (\`deep\`), and starts the worker for the last two.
                Answer inline only when the whole request is one step: a greeting, a factual answer, a single command whose output is a few lines, or a change you can see in one file.
                Use \`subagent_deep\` for reasoning, code logic, refactoring, architecture, and other hard coding. Use \`subagent_light\` for mechanical but token-heavy work: reading many files, mapping a folder, bulk edits, summarizing long output, running a test suite. Call \`decide\` for a typed choice among explicit options. When those tools are absent, pass provider and model explicitly to \`subagent\`; never leave light work on the parent route.`

const DELEGATION_OLD = `              - id: tool-subagent
                name: '@deepseek-ai/dsh-tool-subagent'
                config:
                  provider: spawn
                  toolName: subagent
                  modelSelection: true
                  modelDiscovery: true`

const DELEGATION_NEW = `${DELEGATION_OLD}
              - id: tool-subagent-light
                name: '@deepseek-ai/dsh-tool-subagent'
                config:
                  provider: spawn
                  toolName: subagent_light
                  # Provider/model/effort come from <profile>/subagent-routes.json.
                  agentOptions: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-routed-subagents/routes').agentOptions('light', baseUrl)
              - id: tool-subagent-deep
                name: '@deepseek-ai/dsh-tool-subagent'
                config:
                  provider: spawn
                  toolName: subagent_deep
                  # Provider/model/effort come from <profile>/subagent-routes.json.
                  agentOptions: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-routed-subagents/routes').agentOptions('deep', baseUrl)
              - id: tool-route-task
                name: 'dsh-routed-subagents/route-task'
                config:
                  minConfidence: 0.6
                  # Jev picks light or deep, then the tool starts that pinned route.
                  routes:
                    light: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-routed-subagents/routes').agentOptions('light', baseUrl)
                    deep: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-routed-subagents/routes').agentOptions('deep', baseUrl)
                  providers: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-routed-subagents/routes').decideProviders(baseUrl)
                  # Light workers run the lean preset: a delegation must not pay
                  # for tool schemas the mechanical work never uses.
                  presets:
                    light: worker-light`

let preset = body
  .replace('- id: preset-standard', '- id: preset-routed')
  .replace(`      config:
        id: standard
        order: 1
`, `      config:
        id: routed
        name: Routed
        description: 'Pins subagent routes: deepseek for hard work, gpt-6-luna for light work, Jev for typed choices.'
        order: 2
`)
  .replace(PERSONA_OLD, PERSONA_NEW)
  .replace(DELEGATION_OLD, DELEGATION_NEW)

if (!preset.includes('tool-subagent-light') || !preset.includes('tool-route-task') || !preset.includes('id: routed')) {
  throw new Error('routed preset rewrite did not apply; shipped standard preset changed shape')
}

const WORKER_PRESET = `
# A lean execution preset for light workers. The standard preset carries ~40
# tools and every subagent pays for their schemas at startup; a mechanical
# worker does not need goal, plan, schedule, office, present or delegation
# tools, and dropping them cuts the fixed cost of each delegation.
- insert:
    - id: preset-worker-light
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: worker-light
        name: Worker (light)
        description: 'Lean execution preset for mechanical, token-heavy work: file, shell, web, todo, and skill tools only.'
        order: 3
        plugins:
          - id: persona
            name: '@deepseek-ai/dsh-persona'
            config:
              prefix: |
                You are a worker subagent powered by the {{model}} model.
                You receive one task, do it, and report the result concisely.
                There is no delegation tool here: do the work yourself instead of spawning more agents.
                Read before you write, prefer existing commands over new machinery, and report concrete evidence: paths, command output, or a diff. If the task needs judgement the files cannot support, say so instead of guessing.
          - id: time-context
            name: '@deepseek-ai/dsh-time-context'
          - id: tool-bash
            name: '@deepseek-ai/dsh-tool-bash'
            disabled: !!js process.platform === 'win32'
          - id: tool-pwsh
            name: '@deepseek-ai/dsh-tool-pwsh'
            disabled: !!js process.platform !== 'win32'
          - id: tool-fs
            name: '@deepseek-ai/dsh-tool-fs'
            config:
              applyPatch: false
          - id: tool-fs-search
            name: '@deepseek-ai/dsh-tool-fs-search'
            config:
              sampleOverCapGlobResults: false
          - id: tool-web
            name: '@deepseek-ai/dsh-tool-web'
            config:
              fetch: true
              searchTimeoutMs: 60000
          - id: tool-todo
            name: '@deepseek-ai/dsh-tool-todo'
            config:
              allowParallelInProgress: true
          - id: skill-filesystem
            name: '@deepseek-ai/dsh-skill-filesystem'
            config:
              customSkillDirs:
                - !!js process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')
          - id: tool-skill
            name: '@deepseek-ai/dsh-tool-skill'
          - id: compaction
            name: cordis:group
            group: true
            isolate:
              compaction: true
              toolResultPruner: true
            config:
              - id: compaction-basic
                name: '@deepseek-ai/dsh-compaction-basic'
              - id: tool-result-pruner
                name: '@deepseek-ai/dsh-compaction-tool-result-pruner'
                config:
                  thresholdChars: 8192
                  headChars: 4096
                  tailChars: 1024
`

const header = `# dsh-routed-subagents bundle patch.
#
# 1. Inserts the Host \`decide\` tool (Jev / TypeSafe System One).
# 2. Inserts the \`routed\` agent preset: an exact copy of the shipped standard
#    preset plus two pinned delegation tools, a Jev-decided \`route_task\` tool,
#    and a delegation persona.
# 3. Inserts the lean \`worker-light\` preset that light delegations run on.
# 4. Keeps \`standard\` as the default: select \`Routed\` per session in the UI.
#
# Generated from the installed standard preset; re-run tools/gen-patch.mjs after
# a DSH upgrade that changes presets/standard.patch.yml.
#
# Routes are not hardcoded here: lib/routes.cjs merges the shipped defaults with
# <profile>/subagent-routes.json (or $DSH_HOME/subagent-routes.json).

- insert:
    - id: tool-decide
      name: 'dsh-routed-subagents'
      config:
        minConfidence: 0.6
        # Jev routes, overridable from <profile>/subagent-routes.json.
        providers: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-routed-subagents/routes').decideProviders(baseUrl)

`

writeFileSync(new URL('../cordis.patch.yml', import.meta.url), header + preset + WORKER_PRESET)
console.log('wrote cordis.patch.yml')
