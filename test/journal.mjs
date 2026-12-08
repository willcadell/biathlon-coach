// The weekly journal pull, on a made-up sitemap and page. Part of `npm test`.
import { addTo, articlesIn, issueFrom, newOnes, tagsFor, titleFrom } from '../scripts/pull-journal.mjs'

let failures = 0
const ok = (name, cond) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); if (!cond) failures++ }

const base = 'https://www.ibuacademy.com/science/journal'
const sitemap = `<urlset>
 <url><loc>${base}</loc></url>
 <url><loc>${base}/issue-6-june-2026/article/journal-article-10.71006ABCD1234</loc></url>
 <url><loc>${base}/issue-7-november-2026/article/journal-article-10.71006NEWW0001</loc></url>
 <url><loc>https://example.com/science/journal/issue-7-november-2026/article/journal-article-10.71006EVIL0001</loc></url>
</urlset>`
const tracker = () => ({ lastChecked: '2026-10-17', issues: [{ number: 6, date: '2026-06', path: 'issue-6-june-2026', added: '2026-10-17', articles: [{ title: 'Old', doi: '10.71006/abcd1234' }] }] })

const found = articlesIn(sitemap)
ok('journal: only the IBU’s article pages are read from the sitemap', found.length === 2 && found.every((a) => a.url.startsWith(base)))
ok('journal: an issue path gives its number and month', issueFrom('issue-7-november-2026').date === '2026-11' && issueFrom('journal-issue-1-January-2024').number === 1 && issueFrom('about') === null)
ok('journal: a known article is not new, whatever the case of its DOI', newOnes(tracker(), found).map((a) => a.doi).join() === '10.71006/NEWW0001')
ok('journal: the title is the page heading as plain text', titleFrom('<h1 class="x">Aiming &amp; <em>breathing</em>&#x2019;s role </h1>') === 'Aiming & breathing’s role')
ok('journal: topics come from the title', tagsFor('Trigger control under race pressure').join() === 'shooting,racing,mental' && tagsFor('Something else').join() === 'coaching')

const t = tracker()
const fresh = newOnes(t, found).map((a) => ({ ...a, title: 'Breathing in the standing position' }))
const added = addTo(t, fresh, '2026-12-14')
const issue = t.issues.find((i) => i.number === 7)
ok('journal: a new issue is added with today as its news date', added.length === 1 && issue.added === '2026-12-14' && issue.date === '2026-11' && t.lastChecked === '2026-12-14')
ok('journal: a new shooting article is queued for the monthly reading', issue.articles[0].status === 'pending' && issue.articles[0].tags.includes('shooting'))
ok('journal: nothing is removed and nothing new means no change', t.issues[0].articles.length === 1 && addTo(t, [], '2027-01-01').length === 0 && t.lastChecked === '2026-12-14')
ok('journal: an article with no readable title is left out', addTo(tracker(), [{ ...found[1], title: '' }], '2026-12-14').length === 0)

console.log(failures === 0 ? '\nAll journal checks passed.' : `\n${failures} check(s) failed.`)
if (failures > 0) process.exit(1)
