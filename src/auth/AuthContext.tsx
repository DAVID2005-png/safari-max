import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { getUserFacingError, isInvalidRefreshTokenError } from '../lib/userFacingError'

type AuthContextValue = {
  session: Session | null
  isAdmin: boolean
  authLoading: boolean
  authError: string
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)
  const [authError, setAuthError] = useState('')

  useEffect(() => {
    let active = true
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        setSession(nextSession)
        if (!nextSession) setIsAdmin(false)
      }
    })

    void (async () => {
      try {
        const { data, error } = await supabase.auth.getSession()
        if (!active) return
        if (error) {
          console.error('[SAFARI MAX] Impossible de restaurer la session.', error)
          setAuthError(getUserFacingError(error, 'Impossible de restaurer votre session SAFARI MAX. Reconnectez-vous.'))
          if (isInvalidRefreshTokenError(error)) {
            const { error: clearError } = await supabase.auth.signOut({ scope: 'local' })
            if (clearError) console.error('[SAFARI MAX] Impossible de nettoyer la session locale.', clearError)
          }
          setSession(null)
        } else {
          setSession(data.session)
        }
      } catch (error) {
        if (active) {
          console.error('[SAFARI MAX] Erreur pendant la restauration de session.', error)
          setAuthError(getUserFacingError(error, 'Impossible de restaurer votre session SAFARI MAX. Reconnectez-vous.'))
          setSession(null)
        }
      } finally {
        if (active) setAuthLoading(false)
      }
    })()

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    let active = true
    const loadRole = async () => {
      setIsAdmin(false)
      setAuthError('')
      if (!session?.user.id) return

      const { data, error } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', session.user.id)
        .eq('role', 'admin')
        .maybeSingle()

      if (!active) return
      if (error) {
        console.error('[SAFARI MAX] Impossible de vérifier les droits du compte.', error)
        setAuthError(getUserFacingError(error, 'Impossible de vérifier les droits de ce compte pour le moment.'))
        return
      }
      setIsAdmin(data?.role === 'admin')
    }

    void loadRole()
    return () => { active = false }
  }, [session?.user.id])

  useEffect(() => {
    const userId = session?.user.id
    if (!userId) return
    let active = true
    const recordLastSeen = async () => {
      const { error } = await supabase.rpc('record_last_seen')
      if (active && error) {
        console.error('[SAFARI MAX] Impossible de mettre à jour la dernière activité.', error)
        setAuthError(getUserFacingError(error, 'Impossible de mettre à jour votre activité pour le moment.'))
      }
    }
    void recordLastSeen()
    const heartbeat = window.setInterval(() => { void recordLastSeen() }, 60 * 1000)
    const onVisibilityChange = () => {
      void recordLastSeen()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      active = false
      window.clearInterval(heartbeat)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [session?.user.id])

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut()
    if (error) throw error
  }, [])

  const value = useMemo(
    () => ({ session, isAdmin, authLoading, authError, signOut }),
    [session, isAdmin, authLoading, authError, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
