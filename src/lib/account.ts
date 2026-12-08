/**
 * Deleting your own account. The database does the records
 * (delete_my_account); this removes the files first, which SQL can't, and
 * clears the device afterwards.
 */
import { currentUserId, signOut } from './auth'
import { removePhotosUnder } from './photoStore'
import { supabase } from './supabase'

export interface DeletionPlan {
  platformAdmin: boolean
  /** Clubs that need another admin before the account can go. */
  blocked: string[]
  /** Clubs with no other coach, which close along with the account. */
  closing: { id: string; name: string; athletes: number }[]
}

export async function accountDeletionPlan(): Promise<DeletionPlan> {
  const { data, error } = await supabase.rpc('account_deletion_plan')
  if (error) throw error
  return data as DeletionPlan
}

/** Photos saved to the server before they moved onto the device. */
async function removeStoredPhotos(userId: string): Promise<void> {
  const bucket = supabase.storage.from('target-photos')
  // A page at a time: removing a page brings the next one to the front. The
  // pass limit only guards against a removal that quietly does nothing.
  for (let pass = 0; pass < 100; pass++) {
    const { data, error } = await bucket.list(userId, { limit: 100 })
    if (error) throw error
    if (!data || data.length === 0) return
    const { error: removeError } = await bucket.remove(data.map((f) => `${userId}/${f.name}`))
    if (removeError) throw removeError
  }
  throw new Error('Could not remove your stored photos')
}

export async function deleteAccount(plan: DeletionPlan): Promise<void> {
  const userId = await currentUserId()
  await removeStoredPhotos(userId)
  if (plan.closing.length > 0) {
    const { error } = await supabase.storage.from('club-logos').remove(plan.closing.map((c) => `${c.id}/logo.jpg`))
    if (error) throw error
  }
  const { error } = await supabase.rpc('delete_my_account')
  if (error) throw error

  // The account is gone; nothing below may stop the app from forgetting it.
  await removePhotosUnder(`${userId}/`)
  await signOut().catch(() => undefined)
  try {
    localStorage.clear()
    sessionStorage.clear()
  } catch { /* a private window has nothing to clear */ }
  window.location.assign('/')
}
