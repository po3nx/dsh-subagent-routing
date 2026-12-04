# dsh-subagent-routing

A DeepSeek Harness (DSH) bundle that makes delegation routes explicit.

It adds two things to a profile:

- **A `Routed` agent preset** — the shipped `standard` preset with delegation turned into a
  routing policy: `subagent_deep` always runs on the hard-work route, `subagent_light` always
  runs on the cheap route, and a persona tells the lead agent which one to pick. The default
  `standard` preset is left untouched, so nothing changes until you select **Routed**.
- **A `decide` tool** — a typed choice among 2–8 explicit options, answered by the Jev
  (TypeSafe System One) decision model, with confidence and per-option probabilities instead of
  prose.

![A lead agent delegating hard work to a deep subagent, light work to a light subagent, and typed choices to the Jev decide tool](docs/preview.svg)

## What you get

| Tool | Route | Use it for |
| --- | --- | --- |
| `subagent_deep` | `opencode-go` / `deepseek-v4.1-flash`, reasoning `high` | reasoning, code logic, refactoring, architecture, hard coding |
| `subagent_light` | `opencode-go` / `gpt-6-luna`, reasoning `low` | plain chat, one tool call, web search, folder mapping, summarizing, git inspection, data formatting |
| `subagent` / `subagent_fork` | inherited (unchanged) | work that needs explicit provider/model overrides or the parent's context |
| `decide` | Jev via `opencode-go` or `typesafe` | a calibrated pick among explicit options: approach, library, file, include-vs-exclude, risk verdict |

`decide` never writes prose. The result carries `choice`, `confidence`, `uncertain` (below the
`minConfidence` gate, `0.6` by default), `provider`, `model`, and sorted `candidates`.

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
    "dsh-subagent-routing": "github:po3nx/dsh-subagent-routing"
  },
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-subagent-routing"]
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

### From a local checkout (development)

```bash
dsh plugin --profile web add link:/absolute/path/to/dsh-subagent-routing
```

A `link:` dependency runs the working copy directly and is registered in
`dsh.profile.bundles` the same way, so a change to the checkout takes effect on the next
restart without a publish step. Installing a registry spec later replaces the link.

## Use it

1. Start a session and pick **Routed** in the agent-preset selector (the preset is listed after
   the bundle is active; `standard` stays the default).
2. The lead agent now sees `subagent_deep`, `subagent_light`, and `decide` next to the normal
   tools. Nothing is pinned when you keep using `standard`.

## Choosing your routes

The routes live in `cordis.patch.yml`, under `preset-routed` →

```yaml
- id: tool-subagent-light
  name: '@deepseek-ai/dsh-tool-subagent'
  config:
    provider: spawn
    toolName: subagent_light
    agentOptions:
      provider: opencode-go      # change to a provider your profile configures
      model: gpt-6-luna
      reasoningEffort: low
```

Change `provider`, `model`, and `reasoningEffort` to whatever your profile offers. For a
registry install, edit the copy under
`~/.dsh/profiles/web/node_modules/dsh-subagent-routing/cordis.patch.yml` and restart — or fork
this repository, change it there, and install your fork.

## How it is built

```
lib/index.js        the `decide` tool (Jev route selection, validation, output schema)
lib/jev.js          minimal TypeSafe System One client (fetch + timeouts)
cordis.patch.yml    the bundle patch: `decide` insert + `routed` preset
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

## Limitations

- The routes are hardcoded: the preset pins concrete provider/model ids. A profile without
  `opencode-go` must be edited as shown above.
- `decide` requires a Jev-compatible endpoint. It is not a general chat model and cannot
  replace a subagent for open-ended work.
- The bundle changes nothing until you select the **Routed** preset.

## License

MIT — see [LICENSE](LICENSE).
