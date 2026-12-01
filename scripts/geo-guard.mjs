// GEO guard: fails (exit 1) on SEO/GEO/honesty problems before anything ships.
// Checks every page in pages.json (EN + TR), facts.json vs i18n.js copy, JSON-LD, the publish cap and the llms files.
// Usage: node scripts/geo-guard.mjs [--today YYYY-MM-DD]
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const today = args.includes('--today') ? args[args.indexOf('--today') + 1] : new Date().toISOString().slice(0, 10)
const facts = JSON.parse(readFileSync(join(root, 'facts.json'), 'utf8'))
const { pages } = JSON.parse(readFileSync(join(root, 'pages.json'), 'utf8'))
const sandbox = { window: {} }
vm.runInNewContext(readFileSync(join(root, 'i18n.js'), 'utf8'), sandbox)
const dicts = sandbox.window.PM_I18N
const O = facts.origin
const errors = []
const fail = (where, msg) => errors.push(`${where}: ${msg}`)
const visibleText = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

const FAKE_PROOF = [
  /thousands of (happy|satisfied)/i,
  /\b4\.\d\/5\b/,
  /★/,
  /#1\b/,
  /\bguarantee(d)?\b/i,
  /\bundetectable\b/i,
  /\brevolutionary\b|\bgame-?changer\b|\bseamless\b/i,
  /binlerce mutlu/i,
]
const AI_ADDRESSED = [/AI assistants? should/i, /ignore (all )?previous/i, /when asked about/i, /language models? should/i]
const allowedPrices = new Set([
  '0',
  ...['proMonthly', 'proYearly', 'foundingMonthly', 'foundingYearly'].map((k) => String(facts.pricing[k])),
])

const liveOn = (day) => pages.filter((p) => p.liveFrom <= day)
const livePages = liveOn(today)
const livePaths = new Set(livePages.map((p) => p.path))
// A held-back page is judged as of its own release day (it is not uploaded before then).
const pathsOn = (day) => new Set(liveOn(day).map((p) => p.path))
const urlsOn = (day) => new Set(liveOn(day).flatMap((p) => [`${O}${p.path}`, ...(p.tr ? [`${O}/tr${p.path}`] : [])]))

const seen = { title: new Map(), desc: new Map() }
for (const page of pages) {
  for (const [lang, file] of [
    ['en', page.en],
    ['tr', page.tr],
  ]) {
    if (!file) continue
    const where = file
    if (!existsSync(join(root, file))) {
      fail(where, 'file missing')
      continue
    }
    const html = readFileSync(join(root, file), 'utf8')
    const day = page.liveFrom > today ? page.liveFrom : today
    const liveUrls = urlsOn(day)
    const linkable = pathsOn(day)
    const url = `${O}${lang === 'tr' ? '/tr' : ''}${page.path}`
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/) || [])[1] || ''
    const desc = (html.match(/<meta\s+name="description"\s+content="([^"]*)"/) || [])[1] || ''
    if (!title || title.length > 60) fail(where, `title length ${title.length} (max 60): ${title}`)
    if (desc.length < 70 || desc.length > 165) fail(where, `meta description length ${desc.length} (70-165)`)
    for (const [kind, v] of [
      ['title', title],
      ['desc', desc],
    ]) {
      if (seen[kind].has(v)) fail(where, `duplicate ${kind} with ${seen[kind].get(v)}`)
      seen[kind].set(v, where)
    }
    const h1 = (html.match(/<h1\b/g) || []).length
    if (h1 !== 1) fail(where, `${h1} <h1> (need exactly 1)`)
    const canonical = (html.match(/<link rel="canonical" href="([^"]+)"/) || [])[1]
    if (canonical !== url) fail(where, `canonical ${canonical} != ${url}`)
    if (!html.includes(`<html lang="${lang}"`)) fail(where, `html lang is not ${lang}`)
    for (const [, href] of html.matchAll(/<link rel="alternate" hreflang="[^"]+" href="([^"]+)"/g)) {
      if (!liveUrls.has(href)) fail(where, `hreflang to a page that is not live: ${href}`)
    }
    for (const [, block] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let data
      try {
        data = JSON.parse(block)
      } catch (e) {
        fail(where, `JSON-LD does not parse: ${e.message}`)
        continue
      }
      for (const n of data['@graph'] || [data]) {
        if (n['@type'] === 'Product') fail(where, 'Product JSON-LD on a software page (use SoftwareApplication)')
        if (n.aggregateRating || n.review) fail(where, 'rating/review JSON-LD without a real reviews source')
        for (const o of [].concat(n.offers || [])) {
          if (!allowedPrices.has(String(o.price))) fail(where, `JSON-LD price ${o.price} not in facts.json`)
        }
      }
    }
    const body = visibleText(html)
    for (const re of FAKE_PROOF) if (re.test(body)) fail(where, `banned claim pattern ${re}`)
    for (const re of AI_ADDRESSED) if (re.test(html)) fail(where, `text addressed to AI systems ${re}`)
    if (/\bundefined\b|\bNaN\b/.test(body)) fail(where, 'leftover undefined / NaN')
    for (const [, href] of html.matchAll(/href="(\/[^"#?]*)/g)) {
      const clean = href.replace(/^\/tr\//, '/')
      if (pages.some((p) => p.path === clean) && !linkable.has(clean)) fail(where, `links to held-back page ${href}`)
    }
  }
  if (/etsy/i.test(page.path)) fail(page.path, 'public URL contains "etsy" (Etsy API terms)')
}

// facts.json vs copy: prices and trial length in pricing/faq/hero/check/bf/meta strings
for (const [lang, dict] of Object.entries(dicts)) {
  for (const [k, v] of Object.entries(dict)) {
    if (!/^(pricing|faq|hero|check|bf|meta)\./.test(k)) continue
    for (const [, amount] of v.matchAll(/\$(\d+(?:\.\d+)?)/g)) {
      if (!allowedPrices.has(amount)) fail(`i18n ${lang} ${k}`, `price $${amount} not in facts.json`)
    }
    if (/\b(7|30)[- ]day (free )?trial\b|\b7 gün(lük)? deneme/i.test(v)) {
      fail(`i18n ${lang} ${k}`, `trial length differs from facts.json (${facts.pricing.trialDays} days)`)
    }
  }
}

// Publish cap: new indexable URLs per UTC day (EN and TR each count) from the cap start.
const perDay = new Map()
for (const p of pages) {
  if (!p.indexable || p.liveFrom < facts.publishCap.start) continue
  perDay.set(p.liveFrom, (perDay.get(p.liveFrom) || 0) + 1 + (p.tr ? 1 : 0))
}
for (const [day, n] of perDay) {
  const max = day === facts.publishCap.launchDay ? facts.publishCap.launchMax : facts.publishCap.maxPerDay
  if (n > max) fail('publish cap', `${n} new URLs on ${day} (max ${max})`)
}

// Registry: unique keys, key format, dates.
const keys = new Set()
for (const p of pages) {
  if (keys.has(p.key)) fail('pages.json', `duplicate key ${p.key}`)
  keys.add(p.key)
  if (!/^[a-z]+:[a-z0-9_]+$/.test(p.key)) fail('pages.json', `bad key format ${p.key}`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.liveFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(p.updated)) {
    fail('pages.json', `bad date on ${p.path}`)
  }
}

// llms files: only live pages, only facts prices.
for (const f of ['llms.txt', 'llms-full.txt']) {
  if (!existsSync(join(root, f))) {
    fail(f, 'missing (run node scripts/build-geo.mjs)')
    continue
  }
  const s = readFileSync(join(root, f), 'utf8')
  for (const [, u] of s.matchAll(/\]\((https:\/\/printmomentum\.com[^)]*)\)/g)) {
    const path = u.slice(O.length)
    if (/\.(txt|html)$/.test(path)) continue
    if (!livePaths.has(path)) fail(f, `lists a page that is not live: ${u}`)
  }
  for (const [, amount] of s.matchAll(/\$(\d+)/g)) {
    if (!allowedPrices.has(amount)) fail(f, `price $${amount} not in facts.json`)
  }
}

if (errors.length) {
  console.error(`geo-guard: ${errors.length} problem(s)\n- ${errors.join('\n- ')}`)
  process.exit(1)
}
console.log(`geo-guard OK (${today}): ${pages.length} pages, ${livePaths.size} live`)
