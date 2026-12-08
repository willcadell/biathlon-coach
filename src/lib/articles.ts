/**
 * The IBU's coaching-journal articles, as listed by the monthly journal watch (docs/ibu-journal/tracker.json), so
 * athletes and coaches can see what is out and read the originals at the IBU. Titles, topics and links only: the
 * app does not reproduce articles. A new issue reaches the app when the updated list is committed and deployed.
 */
import tracker from '../../docs/ibu-journal/tracker.json'

export const ARTICLE_TAGS = ['shooting', 'training', 'racing', 'mental', 'coaching', 'recovery', 'equipment'] as const
export type ArticleTag = (typeof ARTICLE_TAGS)[number]

export const ARTICLE_TAG_LABEL: Record<ArticleTag, string> = {
  shooting: 'Shooting', training: 'Training', racing: 'Racing', mental: 'Mental', coaching: 'Coaching',
  recovery: 'Recovery & health', equipment: 'Equipment',
}

export interface Article {
  title: string
  url: string
  issue: number
  /** The issue's month, "2026-06". */
  month: string
  /** When the app's list first had it, "2026-10-17": what "new" is measured from. */
  added: string
  tags: ArticleTag[]
}

interface TrackedIssue {
  number: number
  date: string
  added?: string
  path?: string
  articles?: { title: string; url?: string; doi?: string; tags?: string[] }[]
}

/** The list is written by an automated read of a web page, so only links to the IBU's own site are passed on. */
const IBU = 'https://www.ibuacademy.com/'

/** The article's page. The watch sometimes records only the DOI; the IBU's address is built from it and the issue. */
function pageOf(issuePath: string | undefined, url: string | undefined, doi: string | undefined): string {
  if (url) return url
  const suffix = doi?.match(/^10\.71006\/([A-Za-z0-9]+)$/)?.[1]
  return suffix && issuePath && /^[A-Za-z0-9-]+$/.test(issuePath) ? `${IBU}science/journal/${issuePath}/article/journal-article-10.71006${suffix}` : ''
}

export function articlesFrom(issues: TrackedIssue[]): Article[] {
  return issues
    .flatMap((i) => (i.articles ?? []).map((a) => ({
      title: a.title,
      url: pageOf(i.path, a.url, a.doi),
      issue: i.number,
      month: i.date,
      added: i.added ?? `${i.date}-01`,
      tags: (a.tags ?? []).filter((t): t is ArticleTag => (ARTICLE_TAGS as readonly string[]).includes(t)),
    })))
    .filter((a) => a.title && a.url.startsWith(IBU))
    .sort((a, b) => b.month.localeCompare(a.month) || b.issue - a.issue)
}

export const ARTICLES: Article[] = articlesFrom(tracker.issues as TrackedIssue[])

/** How long an addition counts as news. */
export const NEW_FOR_DAYS = 45

/** The articles worth telling a reader about: added recently, and after whatever they have already seen. */
export function newArticles(articles: Article[], seen: string | null, today: Date = new Date()): Article[] {
  const cutoff = new Date(today.getTime() - NEW_FOR_DAYS * 86_400_000).toISOString().slice(0, 10)
  return articles.filter((a) => a.added >= cutoff && (!seen || a.added > seen))
}

const SEEN_KEY = '545.articlesSeen'

/** The latest addition this device has seen, or null. */
export function seenArticles(): string | null {
  try { return localStorage.getItem(SEEN_KEY) } catch { return null }
}

export function markArticlesSeen(articles: Article[] = ARTICLES): void {
  const latest = articles.reduce((m, a) => (a.added > m ? a.added : m), '')
  try { if (latest) localStorage.setItem(SEEN_KEY, latest) } catch { /* the note simply shows again */ }
}

/** "Issue 6 · June 2026". */
export function issueLabel(a: Pick<Article, 'issue' | 'month'>): string {
  const [y, m] = a.month.split('-').map(Number)
  return `Issue ${a.issue} · ${new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`
}
