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
                Route delegation explicitly. Use \`subagent_deep\` for reasoning, code logic, refactoring, architecture, and other hard coding. Use \`subagent_light\` for plain chat, a single tool call, web search, folder mapping, summarizing output, git inspection, and data formatting. Use \`route_task\` when a task should be delegated but the right route is unclear: Jev picks the route and starts that subagent in one step. Call \`decide\` for a typed choice among explicit options. When those tools are absent, pass provider and model explicitly to \`subagent\`; never leave light work on the parent route.`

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
                  agentOptions: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-subagent-routing/routes').agentOptions('light', baseUrl)
              - id: tool-subagent-deep
                name: '@deepseek-ai/dsh-tool-subagent'
                config:
                  provider: spawn
                  toolName: subagent_deep
                  # Provider/model/effort come from <profile>/subagent-routes.json.
                  agentOptions: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-subagent-routing/routes').agentOptions('deep', baseUrl)
              - id: tool-route-task
                name: 'dsh-subagent-routing/route-task'
                config:
                  minConfidence: 0.6
                  # Jev picks light or deep, then the tool starts that pinned route.
                  routes:
                    light: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-subagent-routing/routes').agentOptions('light', baseUrl)
                    deep: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-subagent-routing/routes').agentOptions('deep', baseUrl)
                  providers: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-subagent-routing/routes').decideProviders(baseUrl)`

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

const header = `# dsh-subagent-routing bundle patch.
#
# 1. Inserts the Host \`decide\` tool (Jev / TypeSafe System One).
# 2. Inserts the \`routed\` agent preset: an exact copy of the shipped standard
#    preset plus two pinned delegation tools, a Jev-decided \`route_task\` tool,
#    and a delegation persona.
# 3. Keeps \`standard\` as the default: select \`Routed\` per session in the UI.
#
# Generated from the installed standard preset; re-run tools/gen-patch.mjs after
# a DSH upgrade that changes presets/standard.patch.yml.
#
# Routes are not hardcoded here: lib/routes.cjs merges the shipped defaults with
# <profile>/subagent-routes.json (or $DSH_HOME/subagent-routes.json).

- insert:
    - id: tool-decide
      name: 'dsh-subagent-routing'
      config:
        minConfidence: 0.6
        # Jev routes, overridable from <profile>/subagent-routes.json.
        providers: !!js process.getBuiltinModule('node:module').createRequire(baseUrl)('dsh-subagent-routing/routes').decideProviders(baseUrl)

`

writeFileSync(new URL('../cordis.patch.yml', import.meta.url), header + preset)
console.log('wrote cordis.patch.yml')
