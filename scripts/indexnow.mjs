// Pings IndexNow (Bing, Yandex, Seznam, Naver, Yep; shared between them) with changed landing URLs.
// The key is public by design: it is served at /<key>.txt (the file next to index.html), which proves we own the host.
// Usage: node scripts/indexnow.mjs --changed          (indexable live pages whose liveFrom or updated is today, UTC, EN + TR)
//        node scripts/indexnow.mjs --all              (every indexable live page, EN + TR, plus legal pages)
//        node scripts/indexnow.mjs https://printmomentum.com/x/ ...   (these URLs)
//        add --today 2026-12-08 to pick the day, --dry-run to print without sending.
// Exit 0 when nothing to send or IndexNow answers 200/202; 1 otherwise.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const today = args.includes('--today') ? args[args.indexOf('--today') + 1] : new Date().toISOString().slice(0, 10)
const facts = JSON.parse(readFileSync(join(root, 'facts.json'), 'utf8'))
const registry = JSON.parse(readFileSync(join(root, 'pages.json'), 'utf8'))
const O = facts.origin.replace(/\/$/, '')
const host = new URL(O).host

const keyFiles = readdirSync(root).filter((f) => /^[0-9a-f]{32}\.txt$/.test(f))
if (keyFiles.length !== 1) {
  console.error(`expected exactly one IndexNow key file (<32 hex>.txt) in the repo root, found ${keyFiles.length}`)
  process.exit(1)
}
const key = keyFiles[0].slice(0, -4)
if (readFileSync(join(root, keyFiles[0]), 'utf8').trim() !== key) {
  console.error(`${keyFiles[0]} must contain exactly its own name without .txt`)
  process.exit(1)
}

const urlsOf = (p) => [`${O}${p.path}`, ...(p.tr ? [`${O}/tr${p.path}`] : [])]
const live = registry.pages.filter((p) => p.indexable && p.liveFrom <= today)
let urls
if (args.includes('--all')) {
  urls = [...live.flatMap(urlsOf), ...registry.legal.map((l) => `${O}${l.path}`)]
} else if (args.includes('--changed')) {
  urls = live.filter((p) => p.liveFrom === today || p.updated === today).flatMap(urlsOf)
} else {
  const skip = new Set([args.indexOf('--today') + 1].filter((i) => i > 0))
  urls = args.filter((a, i) => !a.startsWith('--') && !skip.has(i))
}
if (!urls.length) {
  console.log(`indexnow: nothing to send for ${today}`)
  process.exit(0)
}
const foreign = urls.filter((u) => new URL(u).host !== host)
if (foreign.length) {
  console.error(`indexnow: URLs must be on ${host}: ${foreign.join(', ')}`)
  process.exit(1)
}

const body = { host, key, keyLocation: `${O}/${key}.txt`, urlList: urls }
console.log(`indexnow: ${urls.length} URL(s) for ${today}:\n  ${urls.join('\n  ')}`)
if (args.includes('--dry-run')) process.exit(0)
const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify(body),
})
console.log(`indexnow: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`)
process.exit(res.status === 200 || res.status === 202 ? 0 : 1)
