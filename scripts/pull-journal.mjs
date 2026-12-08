// Adds new articles from the IBU's Journal of Biathlon Coaching to docs/ibu-journal/tracker.json, which the app's
// Library lists. Titles, links and topics only. Reads the IBU's published sitemap (allowed by its robots.txt), so it
// needs no browser, key or account. Run weekly by .github/workflows/journal-articles.yml, or by hand:
//
//   node scripts/pull-journal.mjs [--tracker path] [--out summary.md]
//
// It only ever adds. Everything it writes is reviewed by a person before it reaches the app (the workflow opens a
// pull request). Text from the site is treated as data: tags stripped, length limited, links kept to the IBU's own.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const SITE = 'https://www.ibuacademy.com'
const AGENT = 'Mozilla/5.0 (compatible; journal-list-check)'
const ARTICLE = /^https:\/\/www\.ibuacademy\.com\/science\/journal\/([A-Za-z0-9-]+)\/article\/journal-article-10\.71006([A-Za-z0-9]+)$/
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/** Every journal article in the sitemap. */
export function articlesIn(sitemap) {
  const found = []
  for (const [, url] of sitemap.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const m = url.match(ARTICLE)
    if (m) found.push({ url, path: m[1], doi: `10.71006/${m[2]}` })
  }
  return found
}

/** "issue-7-november-2026" is issue 7, "2026-11". Null for a path that is not an issue. */
export function issueFrom(path) {
  const m = path.match(/issue-(\d+)-([a-z]+)-(\d{4})$/i)
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0
  return month ? { number: Number(m[1]), date: `${m[3]}-${String(month).padStart(2, '0')}` } : null
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ndash: '–', mdash: '—' }
/** The article's heading as plain text. */
export function titleFrom(html) {
  const raw = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? ''
  return raw
    // A line break separates words; other tags sit inside them.
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&([a-z]+);/gi, (all, name) => ENTITIES[name.toLowerCase()] ?? all)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
}

const TOPICS = [
  ['shooting', /shoot|rifle|trigger|\baim|breath|marksm/i],
  ['training', /train|taper|\bload|altitude|progression|monitoring|strength|endurance/i],
  ['racing', /\brac(e|ing)\b|olympic|competition|championship|pacing|venue|world cup/i],
  ['mental', /mental|mindful|attention|psych|confidence|pressure|focus/i],
  ['coaching', /coach|\bteam\b|speaks|interview|leadership/i],
  ['recovery', /sleep|recover|fuel|nutrition|health|injur|illness|underperform/i],
  ['equipment', /equipment|\bpole|\bwax|\bboot|\bski(s)? (selection|preparation)/i],
]
/** A first guess at the topics from the title, for the reviewer to correct. */
export function tagsFor(title) {
  const tags = TOPICS.filter(([, re]) => re.test(title)).map(([tag]) => tag)
  return tags.length ? tags : ['coaching']
}

/** The sitemap's articles that the list does not have yet. DOIs are compared without regard to case. */
export function newOnes(tracker, found) {
  const have = new Set(tracker.issues.flatMap((i) => i.articles.map((a) => String(a.doi).toLowerCase())))
  return found.filter((a) => !have.has(a.doi.toLowerCase()) && issueFrom(a.path))
}

/** Adds articles (with their titles) to the list, under their issues. Returns what was added. */
export function addTo(tracker, articles, today) {
  const added = []
  for (const a of articles) {
    if (!a.title) continue
    const { number, date } = issueFrom(a.path)
    let issue = tracker.issues.find((i) => i.number === number)
    if (!issue) {
      issue = { number, date, path: a.path, articles: [], added: today }
      tracker.issues.push(issue)
      tracker.issues.sort((x, y) => x.number - y.number)
    }
    // "added" is what the app's "New in the library" note is measured from.
    issue.added = today
    const tags = tagsFor(a.title)
    const shooting = tags.includes('shooting')
    issue.articles.push({ title: a.title, doi: a.doi, url: a.url, tags, relevance: shooting ? 'shooting' : 'maybe', status: shooting ? 'pending' : 'unread' })
    added.push({ ...a, issue: number, tags })
  }
  if (added.length) tracker.lastChecked = today
  return added
}

async function get(url) {
  const res = await fetch(url, { headers: { 'user-agent': AGENT } })
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return res.text()
}

async function main() {
  const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback }
  const file = arg('--tracker', 'docs/ibu-journal/tracker.json')
  const tracker = JSON.parse(readFileSync(file, 'utf8'))

  const found = articlesIn(await get(`${SITE}/sitemap.xml`))
  // An empty list means the site has changed shape. Fail loudly rather than report "nothing new" for ever.
  if (found.length === 0) throw new Error('No journal articles found in the sitemap: the site has probably changed.')

  const fresh = newOnes(tracker, found)
  for (const a of fresh) {
    a.title = titleFrom(await get(a.url))
    // The site asks for a second between requests.
    await new Promise((r) => setTimeout(r, 1000))
  }
  const added = addTo(tracker, fresh, new Date().toISOString().slice(0, 10))
  const untitled = fresh.filter((a) => !a.title)

  console.log(`${found.length} articles on the site, ${added.length} new.`)
  for (const a of added) console.log(`  issue ${a.issue}: ${a.title} [${a.tags.join(', ')}]`)
  for (const a of untitled) console.log(`  no title found, left out: ${a.url}`)
  if (!added.length) return

  writeFileSync(file, `${JSON.stringify(tracker, null, 2)}\n`)
  const out = arg('--out')
  if (out) {
    writeFileSync(out, [
      `${added.length} new article${added.length === 1 ? '' : 's'} from the IBU Journal of Biathlon Coaching.`,
      '',
      'Check the titles and topics. **Merging publishes them** to the Library and puts "New in the library" in users’ feeds.',
      '',
      ...added.map((a) => `- Issue ${a.issue}: [${a.title.replace(/[[\]@]/g, '')}](${a.url}) — ${a.tags.join(', ')}`),
      '',
    ].join('\n'))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1) })
}
