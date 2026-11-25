import { useState } from 'react'
import type { FormEvent } from 'react'
import { X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { getUserFacingError } from '../lib/userFacingError'

type AuthDialogProps = {
  open: boolean
  onClose: () => void
}

function getAuthRedirectUrl() {
  const siteUrl = import.meta.env.VITE_SITE_URL?.trim()
  return siteUrl ? new URL(siteUrl, window.location.origin).origin : window.location.origin
}

export function AuthDialog({ open, onClose }: AuthDialogProps) {
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [busy, setBusy] = useState(false)

  if (!open) return null

  const signInWithGoogle = async () => {
    setBusy(true)
    setErrorMessage('')
    setSuccessMessage('')

    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: getAuthRedirectUrl(),
          queryParams: { prompt: 'select_account' },
        },
      })
      if (error) throw error
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erreur inconnue.'
      setErrorMessage(
        /unsupported provider|provider.*not enabled/i.test(message)
          ? 'La connexion Google SAFARI MAX n’est pas encore disponible. Réessayez plus tard.'
          : /redirect.*(not allowed|allowlist|url)|uri.*redirect/i.test(message)
            ? 'La connexion Google n’a pas abouti. L’adresse de SAFARI MAX doit être autorisée pour le site hébergé.'
            : getUserFacingError(error, 'La connexion Google SAFARI MAX a échoué. Vérifiez votre connexion puis réessayez.'),
      )
    } finally {
      setBusy(false)
    }
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setErrorMessage('')
    setSuccessMessage('')

    try {
      if (mode === 'sign-up') {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { username: username.trim(), display_name: displayName.trim() } },
        })
        if (error) throw error
        if (!data.session) {
          setSuccessMessage('Compte créé. Pour vous connecter sans confirmer l’adresse e-mail, le propriétaire doit désactiver la confirmation des adresses dans les paramètres de SAFARI MAX.')
          return
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
      }
      onClose()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Authentification impossible.'
      setErrorMessage(
        mode === 'sign-in' && /invalid login credentials/i.test(message)
          ? 'Adresse ou mot de passe incorrect. Si ce compte utilise Google, choisissez « Continuer avec Google ».'
          : getUserFacingError(error, 'Impossible de créer ou ouvrir votre compte SAFARI MAX. Réessayez dans quelques instants.'),
      )
    } finally {
      setBusy(false)
    }
  }

  const resetPassword = async () => {
    setErrorMessage('')
    setSuccessMessage('')
    if (!email.trim()) {
      setErrorMessage('Saisissez votre adresse e-mail pour recevoir un lien de réinitialisation.')
      return
    }
    setBusy(true)
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: getAuthRedirectUrl(),
      })
      if (error) throw error
      setSuccessMessage('Si cette adresse est enregistrée, un lien de réinitialisation va être envoyé.')
    } catch (error) {
      setErrorMessage(getUserFacingError(error, 'Impossible d’envoyer le lien pour le moment. Réessayez plus tard.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <section className="upload-modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <div className="modal-head">
          <div>
            <span className="eyebrow">SAFARI SOCIAL</span>
            <h2 id="auth-title">{mode === 'sign-in' ? 'Connexion' : 'Créer un compte'}</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X/></button>
        </div>
        <form onSubmit={submit}>
          {mode === 'sign-up' && <>
            <label className="field-label" htmlFor="signup-name">Nom affiché</label>
            <input id="signup-name" className="auth-input" value={displayName} onChange={event => setDisplayName(event.target.value)} required maxLength={80} autoComplete="name"/>
            <label className="field-label" htmlFor="signup-username">Nom d'utilisateur</label>
            <input id="signup-username" className="auth-input" value={username} onChange={event => setUsername(event.target.value)} required minLength={3} maxLength={30} pattern="[A-Za-z0-9._]+" autoComplete="username"/>
          </>}
          <label className="field-label" htmlFor="auth-email">Adresse e-mail</label>
          <input id="auth-email" className="auth-input" type="email" value={email} onChange={event => setEmail(event.target.value)} required autoComplete="email"/>
          <label className="field-label" htmlFor="auth-password">Mot de passe</label>
          <input id="auth-password" className="auth-input" type="password" value={password} onChange={event => setPassword(event.target.value)} required minLength={mode === 'sign-up' ? 12 : undefined} autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}/>
          {mode === 'sign-up' && <p className="modal-note">Utilisez au moins 12 caractères et un mot de passe unique.</p>}
          {errorMessage && <p className="form-error" role="alert">{errorMessage}</p>}
          {successMessage && <p className="form-success" role="status">{successMessage}</p>}
          <button className="btn-gold full" type="submit" disabled={busy}>
            {busy ? 'Veuillez patienter…' : mode === 'sign-in' ? 'Se connecter' : 'Créer mon compte'}
          </button>
        </form>
        <div className="auth-divider"><span>ou</span></div>
        <button className="btn-google" type="button" onClick={signInWithGoogle} disabled={busy}>
          <span className="google-mark" aria-hidden="true">G</span>
          Continuer avec Google
        </button>
        <div className="auth-links">
          {mode === 'sign-in' && <button className="text-link" onClick={resetPassword} disabled={busy}>Mot de passe oublié ?</button>}
          <button className="text-link" onClick={() => {
            setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in')
            setErrorMessage('')
            setSuccessMessage('')
          }}>
            {mode === 'sign-in' ? 'Créer un compte' : 'J’ai déjà un compte'}
          </button>
        </div>
      </section>
    </div>
  )
}
