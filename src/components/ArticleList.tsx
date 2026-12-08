import { useEffect, useState } from 'react'
import { ARTICLES, ARTICLE_TAGS, ARTICLE_TAG_LABEL, issueLabel, markArticlesSeen, newArticles, seenArticles, type ArticleTag } from '../lib/articles'

/** The journal's articles, newest issue first, filtered by topic. Reading one leaves for the IBU's own page. */
export function ArticleList() {
  const [tag, setTag] = useState<ArticleTag | 'all'>('all')
  // Which were new when the list was opened: marking them seen must not remove the "New" mark while reading.
  const [fresh] = useState(() => new Set(newArticles(ARTICLES, seenArticles()).map((a) => a.url)))
  useEffect(() => markArticlesSeen(), [])

  const shown = ARTICLES.filter((a) => tag === 'all' || a.tags.includes(tag))
  const issues = [...new Set(shown.map((a) => a.issue))]

  return (
    <>
      <p className="lede" style={{ marginTop: 8 }}>
        Articles from the IBU’s <em>Journal of Biathlon Coaching</em>, newest first. They open on the IBU’s site.
      </p>
      <div className="seg" role="group" aria-label="Topic" style={{ flexWrap: 'wrap' }}>
        {(['all', ...ARTICLE_TAGS] as const).map((t) => (
          <button key={t} type="button" aria-pressed={tag === t} onClick={() => setTag(t)} style={{ flex: 'none', padding: '6px 12px', fontSize: 13 }}>
            {t === 'all' ? 'All topics' : ARTICLE_TAG_LABEL[t]}
          </button>
        ))}
      </div>
      <p className="meta" style={{ margin: '14px 0 4px' }}>{shown.length} article{shown.length === 1 ? '' : 's'}.</p>

      {issues.map((n) => {
        const list = shown.filter((a) => a.issue === n)
        return (
          <section key={n}>
            <h3 style={{ margin: '18px 0 8px' }}>{issueLabel(list[0])}</h3>
            {list.map((a) => (
              <a key={a.url} className="boutrow" href={a.url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none', color: 'inherit' }}>
                <div className="grow">
                  <div className="title">
                    {a.title} ↗{fresh.has(a.url) && <span className="pill" style={{ marginLeft: 8, color: 'var(--series-1)' }}>New</span>}
                  </div>
                  <div className="meta" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                    {a.tags.map((t) => <span key={t} className="pill">{ARTICLE_TAG_LABEL[t]}</span>)}
                  </div>
                </div>
              </a>
            ))}
          </section>
        )
      })}
    </>
  )
}
