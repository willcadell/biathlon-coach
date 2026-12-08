import { useState } from 'react'
import { accountDeletionPlan, deleteAccount, type DeletionPlan } from '../lib/account'
import { errorMessage } from '../lib/errors'

/** Under Account in Profile: says what will go, then asks for the word before
 *  doing it. There is no undo. */
export function DeleteAccount() {
  const [plan, setPlan] = useState<DeletionPlan | null>(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function start() {
    setBusy(true)
    setError('')
    try {
      setPlan(await accountDeletionPlan())
    } catch (e) {
      setError(errorMessage(e, 'Could not check your account. Check your connection and try again.'))
    } finally {
      setBusy(false)
    }
  }

  function close() {
    setPlan(null)
    setTyped('')
    setError('')
  }

  async function remove() {
    if (!plan) return
    setBusy(true)
    setError('')
    try {
      await deleteAccount(plan)
    } catch (e) {
      setError(errorMessage(e, 'Could not delete your account. Check your connection and try again.'))
      setBusy(false)
    }
  }

  const ready = !busy && typed.trim().toUpperCase() === 'DELETE'
  const problem = error && <div className="notice error" style={{ marginTop: 10, marginBottom: 0 }}>{error}</div>

  if (!plan) {
    return (
      <>
        <button className="secondary danger" style={{ marginTop: 10 }} disabled={busy} onClick={() => void start()}>
          Delete account
        </button>
        {problem}
      </>
    )
  }

  return (
    <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
      {plan.platformAdmin ? (
        <p>The platform admin account can’t be deleted from the app.</p>
      ) : plan.blocked.length > 0 ? (
        <p>
          You’re the only admin of {plan.blocked.join(' and ')}, and other coaches are on it. Make one of them an
          admin on the Club tab first.
        </p>
      ) : (
        <>
          <p style={{ marginTop: 0 }}>
            <strong>This deletes your account for good.</strong> Your training, scores, notes, goals and club posts
            go with it, along with anything you wrote as a coach. To keep a copy, export it from Settings first.
          </p>
          {plan.closing.map((c) => (
            <p key={c.id}>
              <strong>{c.name} will close.</strong> You’re its only coach
              {c.athletes > 0 && `, and its ${c.athletes === 1 ? 'athlete keeps their' : `${c.athletes} athletes keep their`} own training but leave the club`}.
            </p>
          ))}
          <label className="field">
            <span>Type DELETE to confirm</span>
            <input type="text" autoCapitalize="characters" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
          <button
            className="secondary danger"
            style={ready ? undefined : { opacity: 0.45 }}
            disabled={!ready}
            onClick={() => void remove()}
          >
            {busy ? 'Deleting…' : 'Delete my account'}
          </button>
        </>
      )}
      {problem}
      <button className="primary" style={{ marginTop: 10 }} disabled={busy} onClick={close}>
        Keep my account
      </button>
    </div>
  )
}
