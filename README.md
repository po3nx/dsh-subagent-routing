# dsh-routed-subagents

A DeepSeek Harness (DSH) bundle that makes delegation routes explicit.

It adds two things to a profile:

- **A `Routed` agent preset** — the shipped `standard` preset with delegation turned into a
  routing policy: `subagent_deep` always runs on the hard-work route, `subagent_light` always
  runs on the cheap route, and a persona makes `route_task` mandatory before multi-step work. The default
  `standard` preset is left untouched, so nothing changes until you select **Routed**.
- **A `decide` tool** — a typed choice among 2–8 explicit options, answered by the Jev
  (TypeSafe System One) decision model, with confidence and per-option probabilities instead of
  prose.
- **A `route_task` tool** — lets Jev decide *whether* delegating is worth it: `inline` (do it in
  the lead), `light` (mechanical but token-heavy), or `deep` (reasoning-heavy). For the last two
  the tool starts that pinned subagent itself, so the choice and the spawn cannot drift apart.
- **A lean `Worker (light)` preset** — light delegations run on a preset with file, shell, web,
  todo, and skill tools only. Every subagent pays for its tool schemas at startup; dropping the
  ~30 tools a mechanical worker never uses makes each light delegation much cheaper to start.

![A lead agent delegating hard work to a deep subagent, light work to a light subagent, and typed choices to the Jev decide tool](docs/preview.svg)

## What you get

| Tool | Route | Use it for |
| --- | --- | --- |
| `subagent_deep` | `opencode-go` / `deepseek-v4.1-flash`, reasoning `high` | reasoning, code logic, refactoring, architecture, hard coding |
| `subagent_light` | `opencode-go` / `gpt-6-luna`, reasoning `low` | mechanical but token-heavy work: many files, bulk edits, long output, test runs |
| `subagent` / `subagent_fork` | inherited (unchanged) | work that needs explicit provider/model overrides or the parent's context |
| `route_task` | Jev picks `inline`, `light`, or `deep`, and spawns the latter two | **before** multi-step work: reading more than one file, several commands, changes in more than one place |
| `decide` | Jev via `opencode-go` or `typesafe` | a calibrated pick among explicit options: approach, library, file, include-vs-exclude, risk verdict |

`decide` never writes prose. The result carries `choice`, `confidence`, `uncertain` (below the
`minConfidence` gate, `0.6` by default), `provider`, `model`, and sorted `candidates`.

## Who decides what

`route_task` separates two decisions that are easy to conflate:

- The **lead model** (whatever provider/model the session uses) keeps the plan and writes the
  task prompt; it is the strongest model in the pair, so `inline` never loses capability. The
  persona obliges it to call `route_task` before reading more than one file, running more than
  one command, or changing more than one place.
- **Jev** decides *whether* delegating pays off and, if it does, *which* route runs the task.
- The **pinned subagent** does the work and reports back to the lead.

Every subagent starts cold: no parent context and a full tool schema of its own, which costs
roughly 10k input tokens even for a three-token task. That is why the gate treats `inline` as the
default for one-step work and why light workers run the lean preset. Delegation pays off for
mechanical work that would otherwise pull tens of thousands of tokens into the lead transcript,
and for genuinely hard reasoning — not for small tasks.

Jev is a one-shot typed-choice classifier, not a chat model: it never becomes the lead model and
never sees the conversation. A low-confidence answer falls back to `inline` rather than
being pushed to `light` or `deep`: the lead is the strong model, and a wrong delegation pays
child startup twice. When no Jev route is reachable, `route_task` fails loudly so the lead can
fall back to `subagent_light` / `subagent_deep` explicitly.

## Requirements

- DeepSeek Harness with a profile (the examples use `web`), Node.js 20+ and pnpm — both ship
  with a normal DSH install.
- The providers pinned by the preset must exist in the target profile. The default routes use
  the `opencode-go` provider, so the profile's `llm-pi-ai` entry needs it:

  ```yaml
  - id: llm-pi-ai
    name: "@deepseek-ai/dsh-llm-pi-ai"
    config:
      providers:
        opencode-go:
          apiKeyEnv: OPENCODE_GO_API_KEY
  ```

  If you use other providers, change `agentOptions.provider` / `agentOptions.model` in
  `cordis.patch.yml` (see [Choosing your routes](#choosing-your-routes)).
- `decide` needs at least one Jev-compatible key in the environment or DSH credentials:
  `OPENCODE_GO_API_KEY` (route 1) or `TYPESAFE_API_KEY` (route 2). Routes are tried in order and
  a route without a key is skipped, so one key is enough.

## Install

### From the plugin manager (GUI)

Settings → Plugins → install from GitHub, and enter:

```
github:po3nx/dsh-subagent-routing
```

The manager adds the dependency, registers the bundle, and activates it.

### From the CLI

```bash
dsh plugin --profile web add github:po3nx/dsh-subagent-routing
```

The command installs the package and registers it in the profile's
`dsh.profile.bundles`; this is the same dependency the plugin manager writes:

```json
{
  "dependencies": {
    "dsh-routed-subagents": "github:po3nx/dsh-subagent-routing"
  },
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-routed-subagents"]
    }
  }
}
```

Restart the app so the profile is composed again, and check it without starting
the GUI:

```bash
dsh --profile web --dump-config | grep -A1 'tool-decide'
```

Pin a tag or commit for a reproducible install: `github:po3nx/dsh-subagent-routing#v1.0.0`.

### From the registry (npm)

Install the registry spec — not a `github:` spec and not a `link:` one:

```bash
dsh plugin --profile web add dsh-routed-subagents@1.4.2
```

In the GUI, open Settings → Plugins → install and paste the same spec. The plugin manager tool takes
it as `target`:

```
plugin_manager action=install_bundle target=dsh-routed-subagents@1.4.2
```

The manager saves the dependency as a registry range under the package's own name, which is what makes
the bundle updatable. It asks the registry DSH is configured with, then its configured fallbacks; where
npm's registry is slow or blocked, name a mirror for that call instead:

```
plugin_manager action=install_bundle target=dsh-routed-subagents@1.4.2 registry=https://registry.npmmirror.com
```

A registry is an `http(s)` URL: npm's own registry (`https://registry.npmjs.org`) and npmmirror
(`https://registry.npmmirror.com`) both work, and a registry DSH does not know is asked alone rather
than falling through to npm's.

### Update

A bundle installed from a registry shows **Update** in Settings → Plugins as soon as a newer version is
published. The button installs the newest version whose `engines.dsh` accepts the running DSH and saves
the dependency exactly (`--save-exact`), so the profile pins the version it actually runs.

Only a registry install under the package's own name shows it: a `link:` checkout or a `github:` spec
has no published version to move to. To move a `link:` checkout onto the registry copy, remove the
bundle and install the spec above.

To update by hand, use the same call with the newer exact version — after removing the installed one,
because a live profile refuses to install a name it already has:

```
plugin_manager action=remove_bundle target=dsh-routed-subagents
plugin_manager action=install_bundle target=dsh-routed-subagents@1.5.0
```

### From a local checkout (development)

```bash
dsh plugin --profile web add link:/absolute/path/to/dsh-routed-subagents
```

A `link:` dependency runs the working copy directly and is registered in
`dsh.profile.bundles` the same way, so a change to the checkout takes effect on the next
restart without a publish step. Installing a registry spec later replaces the link.

## Use it

1. Start a session and pick **Routed** in the agent-preset selector (the preset is listed after
   the bundle is active; `standard` stays the default). To make it stick, set it as the default
   preset in Settings — the selection is stored per profile, not automatically by installing
   the bundle.
2. The lead agent now sees `subagent_deep`, `subagent_light`, `route_task`, and `decide` next to
   the normal tools. Nothing is pinned when you keep using `standard`, and existing sessions keep
   the preset they started with. Light delegations run the `Worker (light)` preset; you can also
   select it directly for a cheap session with no delegation of its own.

## Choosing your routes

The routes are configuration, not code. At activation the bundle reads a JSON file, merges it
over the shipped defaults, and hands the result to the delegation tools and to `decide`:

1. `<profile>/subagent-routes.json` — e.g. `~/.dsh/profiles/web/subagent-routes.json`
   (one profile)
2. `$DSH_HOME/subagent-routes.json` — every profile on the machine

Copy [`subagent-routes.example.json`](subagent-routes.example.json) to the first path and edit
it. Every field is optional: a file with only `{"deep": {"model": "gpt-6-luna"}}` changes that
model and keeps the shipped provider and effort.

```json
{
  "deep":  { "provider": "opencode-go", "model": "deepseek-v4.1-flash", "reasoningEffort": "high" },
  "light": { "provider": "opencode-go", "model": "gpt-6-luna", "reasoningEffort": "low" },
  "decide": {
    "providers": [
      { "id": "opencode-go", "baseUrl": "https://.../systemone", "model": "jev-1.14",
        "apiKeyEnv": "OPENCODE_GO_API_KEY", "timeoutMs": 8000 }
    ]
  }
}
```

| Key | Meaning |
| --- | --- |
| `deep` | route pinned to `subagent_deep`, and one of the two options `route_task` may choose (`provider`, `model`, `reasoningEffort`) |
| `light` | route pinned to `subagent_light`, and the other `route_task` option; same three fields |
| `decide.providers` | ordered Jev routes for the `decide` and `route_task` tools: `id`, `baseUrl`, `model`, `apiKeyEnv`, optional `timeoutMs`. The first route whose key resolves is used |

Restart `dsh web` after editing; sessions that already exist keep the routes they started
with. A malformed file is ignored with one warning on stderr and the shipped defaults stay, so a
typo never blocks a session.

To inspect what the bundle would load:

```bash
node -e "console.log(require('/path/to/dsh-routed-subagents/lib/routes.cjs').loadRoutes('file://' + require('node:os').homedir() + '/.dsh/profiles/web/'))"
```

Changing the *shape* of the preset — the persona, the tool names, adding routes — still means
editing `cordis.patch.yml` in a fork.

## How it is built

```
lib/index.js        the `decide` tool (validation, output schema)
lib/route-task.js   the `route_task` tool: Jev picks light/deep, then it spawns that route
lib/jev.js          minimal TypeSafe System One client (fetch + timeouts)
lib/routes.cjs      merges subagent-routes.json over the shipped defaults
test/routes.test.mjs  node:test coverage for the route file
test/route-task.test.mjs  node:test coverage for the route choice and bundle wiring
cordis.patch.yml    the bundle patch: `decide` insert, `routed` preset, lean `worker-light` preset
tools/gen-patch.mjs regenerates the preset half from the installed standard preset
locale/en.json      plugin card title and description
locale/id.json      Indonesian card text
docs/DETAIL.md      plugin detail page (one image line)
docs/preview.svg    that image
```

### Regenerating the preset

`preset-routed` is a copy of the shipped `standard` preset, so a DSH upgrade that changes
presets needs a refresh:

```bash
DSH_INSTALL_DIR="$(npm root -g)/@deepseek-ai/dsh" node tools/gen-patch.mjs
```

The script rewrites `cordis.patch.yml` from
`node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml`, re-applies the routing
persona and the two pinned delegation tools, and fails loudly if the shipped preset changed
shape.

## Troubleshooting

The bundle is installed but nothing changed? That is by design — the pinned routes
(`subagent_deep`, `subagent_light`) live in the **Routed** agent preset, and `standard` stays the
default. Check these in order.

1. **Is the bundle composed?** After installing, restart the app, then:

   ```bash
   dsh --profile web --dump-config | grep -E "preset-routed|preset-worker-light|tool-decide|tool-route-task|agent-preset-registry" -A3
   ```

   `preset-routed`, `preset-worker-light`, `tool-decide`, and `tool-route-task` must be there, and
   `agent-preset-registry`'s `default` decides what a new session starts with.

2. **Is the session on Routed?** Selecting the preset is per session. Pick **Routed** in the
   agent-preset selector, or make it the default in Settings so new sessions start there.
   A session on `standard` has only the generic `subagent` tool, so no route is pinned and
   usage stays on the parent model.

3. **Are the routes what you expect?** The server log prints one line per boot:

   ```
   [dsh-routed-subagents] light=opencode-go/gpt-6-luna(low) deep=opencode-go/deepseek-v4.1-flash(high) decide=opencode-go/jev-1.14 > typesafe/jev-latest source=defaults
   ```

   `source=defaults` means no `subagent-routes.json` was found — that file is optional, not
   required.

4. **Is the route actually used?** Every delegation records its route in the child session:

   ```bash
   zstd -dc ~/.dsh/sessions/*/<session-id>/session.v4.jsonl.zstd | head -2
   ```

   Look for `"agentPreset":"routed"` and `"agentProvider"/"agentModel"` in the
   `subagent/descriptor` event (`gpt-6-luna` for light, `deepseek-v4.1-flash` for deep).

5. **Provider missing?** If the profile does not configure the provider a route names, the
   delegation fails loudly instead of silently falling back; add the provider or change the
   route in `subagent-routes.json`.

Note that `gpt-6-luna` is on the same `opencode-go` account as the parent model; usage only
moves once a light or deep delegation actually runs, not merely from installing the bundle.

## Limitations

- The routes are hardcoded: the preset pins concrete provider/model ids. A profile without
  `opencode-go` must be edited as shown above.
- `decide` requires a Jev-compatible endpoint. It is not a general chat model and cannot
  replace a subagent for open-ended work.
- The bundle changes nothing until you select the **Routed** preset.

## License

MIT — see [LICENSE](LICENSE).
