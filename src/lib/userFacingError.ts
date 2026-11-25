function readErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message
  }
  return ''
}

export function isExpiredSessionError(error: unknown) {
  return /\bexp\b.*claim timestamp check failed|jwt expired|token is expired/i.test(readErrorMessage(error))
}

export function isInvalidRefreshTokenError(error: unknown) {
  return /invalid refresh token|refresh token not found|refresh_token_not_found/i.test(readErrorMessage(error))
}

export function getUserFacingError(error: unknown, fallback = 'Une panne SAFARI MAX empêche cette action. Réessayez dans quelques instants.') {
  const message = readErrorMessage(error)
  if (!message) return fallback
  if (isInvalidRefreshTokenError(error) || isExpiredSessionError(error)) {
    return 'Votre session SAFARI MAX a expiré. Reconnectez-vous pour continuer.'
  }
  if (/invalid login credentials/i.test(message)) {
    return 'Adresse e-mail ou mot de passe incorrect. Vérifiez vos identifiants puis réessayez.'
  }
  if (/email not confirmed|email_not_confirmed/i.test(message)) {
    return 'Cette adresse e-mail n’est pas encore confirmée. Vérifiez votre boîte mail ou demandez au propriétaire de SAFARI MAX de désactiver la confirmation des adresses.'
  }
  if (/notallowederror|^permission denied$/i.test(message)) {
    return 'Autorisez l’accès demandé dans les réglages de votre navigateur, puis réessayez.'
  }
  if (/notfounderror|device not found/i.test(message)) {
    return 'Aucun appareil compatible n’a été trouvé. Vérifiez votre caméra ou votre microphone.'
  }
  const isStructuredBackendError = typeof error === 'object'
    && error !== null
    && (
      'code' in error
      || 'details' in error
      || 'hint' in error
      || ('name' in error && /authapierror|postgresterror|storageerror/i.test(String(error.name)))
    )
  if (isStructuredBackendError || /notallowederror|permission denied|row.level security|postgrest|supabase|pgrst|schema cache|jwt|refresh token|postgres|database|fetch failed|failed to fetch|networkerror|violates .*constraint|duplicate key|invalid input syntax/i.test(message)) {
    return fallback
  }
  return message
}
