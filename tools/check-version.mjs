// Guards the release version: a tag must match the version its package.json
// declares, because the plugin manager shows what package.json says, not the tag.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
if (typeof version !== 'string' || version === '') throw new Error('./package.json declares no version')

let tag
try {
  tag = execFileSync('git', ['describe', '--tags', '--exact-match', 'HEAD'], {
    cwd: new URL('..', import.meta.url).pathname.replace(/\/$/, ''),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
} catch {
  console.log(`package.json ${version}; HEAD is not a release tag, nothing to check`)
  process.exit(0)
}

if (tag !== `v${version}`) {
  throw new Error(`tag ${tag} does not match package.json version ${version}: bump "version" before tagging`)
}
console.log(`package.json ${version} matches tag ${tag}`)
