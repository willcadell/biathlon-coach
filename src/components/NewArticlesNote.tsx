import { useState } from 'react'
import { ARTICLES, issueLabel, markArticlesSeen, newArticles, seenArticles } from '../lib/articles'
import { useOpenLibrary } from './LibraryLink'
import { BookOpenIcon } from './icons'

/** A note at the top of the feed when the library has articles this reader has not seen. Drawn by the app from its
 *  own article list, so it needs no post and reaches athletes who are in no club too. */
export function NewArticlesNote() {
  const open = useOpenLibrary()
  const [fresh, setFresh] = useState(() => newArticles(ARTICLES, seenArticles()))
  if (!open || fresh.length === 0) return null

  const dismiss = () => {
    markArticlesSeen()
    setFresh([])
  }

  return (
    <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'flex-start', background: 'color-mix(in srgb, var(--series-1) 7%, var(--surface-1))' }}>
      <div style={{ flex: 'none', color: 'var(--series-1)' }} aria-hidden="true"><BookOpenIcon size={28} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <strong>New in the library</strong>
        <p style={{ margin: '4px 0 8px' }}>
          {fresh.length === 1 ? fresh[0].title : `${fresh.length} new articles, ${issueLabel(fresh[0])}`}
        </p>
        <button className="link" onClick={() => open({ articles: true })}>Read</button>
        <button className="link" style={{ marginLeft: 16 }} onClick={dismiss}>Dismiss</button>
      </div>
    </div>
  )
}
