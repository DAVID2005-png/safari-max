import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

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
      if (active) setSession(nextSession)
    })

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) setAuthError(error.message)
      setSession(data.session)
      setAuthLoading(false)
    })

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
        setAuthError(`Vérification du rôle admin impossible : ${error.message}`)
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
      if (active && error) setAuthError(`Mise à jour de la dernière connexion impossible : ${error.message}`)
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
