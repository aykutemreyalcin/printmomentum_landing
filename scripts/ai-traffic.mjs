// Summarise AI traffic from Caddy's JSON access log (see docs: Caddy `log` block for the landing site).
// Counts per day: AI crawler requests by role (asked / index / training / search), and human landings by channel:
// tagged assistant (referrer host or utm_source), "ai_untagged" (no referrer, no utm, deep landing, a real browser),
// search engines, other referrers, direct home. Bots are never counted as people.
// Usage: node scripts/ai-traffic.mjs <access.log> [--days 7]
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'

const [file] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const days = Number(process.argv.includes('--days') ? process.argv[process.argv.indexOf('--days') + 1] : 7)
if (!file) {
  console.error('usage: node scripts/ai-traffic.mjs <caddy access log (json lines)> [--days 7]')
  process.exit(2)
}

export const ASSISTANT_HOSTS = [
  'chatgpt.com', 'chat.openai.com', 'openai.com', 'perplexity.ai', 'gemini.google.com', 'aistudio.google.com',
  'claude.ai', 'claude.com', 'copilot.microsoft.com', 'edgeservices.bing.com', 'm365.cloud.microsoft',
  'chat.deepseek.com', 'grok.com', 'meta.ai', 'chat.mistral.ai', 'duck.ai', 'chat.qwen.ai', 'kimi.com', 'you.com',
  'poe.com', 'phind.com', 'kagi.com', 'genspark.ai', 'felo.ai', 'pi.ai', 'doubao.com',
]
const BOTS = {
  asked: ['ChatGPT-User', 'Claude-User', 'Perplexity-User', 'MistralAI-User', 'Meta-ExternalFetcher', 'DuckAssistBot'],
  index: ['OAI-SearchBot', 'Claude-SearchBot', 'PerplexityBot', 'YouBot'],
  training: ['GPTBot', 'ClaudeBot', 'Meta-ExternalAgent', 'Amazonbot', 'Bytespider', 'CCBot', 'cohere-ai', 'GoogleOther', 'Applebot-Extended'],
  search: ['Googlebot', 'bingbot', 'Applebot', 'YandexBot', 'DuckDuckBot', 'Baiduspider', 'Brave'],
}
const SEARCH_HOSTS = ['google.', 'bing.com', 'duckduckgo.com', 'yahoo.', 'yandex.', 'search.brave.com', 'ecosia.org']
const GENERIC_BOT = /bot|crawl|spider|slurp|fetch|curl|wget|python|node-fetch|axios|go-http|headless|lighthouse|monitor|preview/i
const PAGE = /(\/|\.html)$/
const ASSET = /\.(css|js|png|ico|svg|jpg|jpeg|webp|woff2?|xml|txt|json|map)$/i

const hostOf = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}
const matchHost = (h, list) => list.some((x) => h === x || h.endsWith(`.${x}`) || (x.endsWith('.') && h.includes(x)))
const botRole = (ua) => {
  for (const [role, names] of Object.entries(BOTS)) {
    const hit = names.find((n) => ua.toLowerCase().includes(n.toLowerCase()))
    if (hit) return [role, hit]
  }
  return GENERIC_BOT.test(ua) ? ['other', 'other-bot'] : null
}

const since = Date.now() - days * 86400e3
const stats = new Map()
const day = (d) => {
  if (!stats.has(d)) stats.set(d, { bots: {}, humans: {}, landings: {} })
  return stats.get(d)
}
const inc = (o, k, n = 1) => (o[k] = (o[k] || 0) + n)

const rl = createInterface({ input: createReadStream(file) })
for await (const line of rl) {
  let e
  try {
    e = JSON.parse(line)
  } catch {
    continue
  }
  const ts = (e.ts || 0) * 1000
  if (ts < since) continue
  const req = e.request || {}
  const h = req.headers || {}
  const ua = (h['User-Agent'] || [''])[0]
  const ref = (h.Referer || [''])[0]
  const uri = req.uri || '/'
  const path = uri.split('?')[0]
  const status = e.status || 0
  const d = day(new Date(ts).toISOString().slice(0, 10))
  const role = botRole(ua)
  if (role) {
    inc(d.bots, `${role[0]}:${role[1]}${status >= 400 ? ` (${status})` : ''}`)
    continue
  }
  // A landing is a page actually served: GET, 200/304 (not the http->https 308s or 404s scanners collect),
  // a page path (/, folder/ or .html, no dot-files), from a real browser user agent.
  if (req.method !== 'GET' || (status !== 200 && status !== 304) || path.startsWith('/api')) continue
  if (ASSET.test(path) || !PAGE.test(path) || path.includes('/.')) continue
  if (!/^Mozilla\/5\.0 \(/.test(ua)) {
    inc(d.bots, 'other:non-browser client')
    continue
  }
  const params = new URLSearchParams(uri.includes('?') ? uri.slice(uri.indexOf('?') + 1) : '')
  const utm = (params.get('utm_source') || '').toLowerCase().replace(/^www\./, '')
  const rh = hostOf(ref)
  let channel
  if (matchHost(utm, ASSISTANT_HOSTS) || matchHost(rh, ASSISTANT_HOSTS)) channel = `ai:${utm || rh}`
  else if (rh === 'printmomentum.com' || rh === 'app.printmomentum.com') continue // internal navigation, not a landing
  else if (matchHost(rh, SEARCH_HOSTS)) channel = 'search'
  else if (rh) channel = `ref:${rh}`
  else if (utm) channel = `utm:${utm}`
  else if (path !== '/' && path !== '/tr/') channel = 'ai_untagged (direct deep landing)'
  else channel = 'direct home'
  inc(d.humans, channel)
  inc(d.landings, `${channel} -> ${path}`)
}

for (const [d, s] of [...stats].sort()) {
  console.log(`\n== ${d}`)
  console.log('crawlers:', JSON.stringify(s.bots))
  console.log('human landings by channel:', JSON.stringify(s.humans))
}
const total = { bots: {}, humans: {}, landings: {} }
for (const s of stats.values()) for (const k of Object.keys(total)) for (const [a, n] of Object.entries(s[k])) inc(total[k], a, n)
console.log(`\n== last ${days} days`)
console.log('crawlers:', JSON.stringify(total.bots, null, 1))
console.log('human landings by channel:', JSON.stringify(total.humans, null, 1))
console.log('top landings:', JSON.stringify(Object.fromEntries(Object.entries(total.landings).sort((a, b) => b[1] - a[1]).slice(0, 25)), null, 1))
console.log('\nNote: "humans" = served page views (GET 200/304, page path, browser user agent) without session data; an upper bound.')
console.log('The owner\'s and our own agents\' visits are included (no IPs are logged). Claude-User hits are usually our Claude Code sessions.')
