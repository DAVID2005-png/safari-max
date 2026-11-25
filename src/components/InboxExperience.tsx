import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Mic, Send, UserPlus, X } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { supabase } from '../lib/supabase'
import { getUserFacingError } from '../lib/userFacingError'

type UserSummary = {
  id: string
  username: string | null
  display_name: string
  avatar_path: string | null
}

type FollowRow = {
  followed_id: string
  followed: UserSummary | null
}

type ConversationRow = {
  id: string
  participant_one: string
  participant_two: string
  updated_at: string
  one: UserSummary | null
  two: UserSummary | null
}

type MessageRow = {
  id: string
  conversation_id: string
  sender_id: string
  body: string
  voice_path: string | null
  created_at: string
  read_at: string | null
  sender: Pick<UserSummary, 'username' | 'display_name'> | null
  voice_url?: string | null
}

type InboxExperienceProps = { onRequestAuth: () => void }

export function InboxExperience({ onRequestAuth }: InboxExperienceProps) {
  const { session } = useAuth()
  const [following, setFollowing] = useState<FollowRow[]>([])
  const [conversations, setConversations] = useState<ConversationRow[]>([])
  const [messages, setMessages] = useState<MessageRow[]>([])
  const [activeConversationId, setActiveConversationId] = useState('')
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [sending, setSending] = useState(false)
  const [startingConversationId, setStartingConversationId] = useState('')
  const [recordingVoice, setRecordingVoice] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const recorder = useRef<MediaRecorder | null>(null)
  const voiceStream = useRef<MediaStream | null>(null)
  const voiceChunks = useRef<Blob[]>([])
  const messageList = useRef<HTMLDivElement>(null)

  const activeConversation = conversations.find(item => item.id === activeConversationId) ?? null
  const activeUserId = session?.user.id ?? ''
  const contact = activeConversation
    ? activeConversation.participant_one === activeUserId ? activeConversation.two : activeConversation.one
    : null

  const loadInbox = useCallback(async () => {
    if (!activeUserId) {
      setLoading(false)
      return
    }
    setErrorMessage('')
    const [followsResult, conversationsResult] = await Promise.all([
      supabase.from('user_follows')
        .select('followed_id, followed:profiles!user_follows_followed_id_fkey(id, username, display_name, avatar_path)')
        .eq('follower_id', activeUserId)
        .returns<FollowRow[]>(),
      supabase.from('conversations')
        .select('id, participant_one, participant_two, updated_at, one:profiles!conversations_participant_one_fkey(id, username, display_name, avatar_path), two:profiles!conversations_participant_two_fkey(id, username, display_name, avatar_path)')
        .or(`participant_one.eq.${activeUserId},participant_two.eq.${activeUserId}`)
        .order('updated_at', { ascending: false })
        .returns<ConversationRow[]>(),
    ])
    const failure = followsResult.error ?? conversationsResult.error
    if (failure) {
      console.error('[SAFARI MAX] Impossible de charger la messagerie.', failure)
      setErrorMessage(`Chargement de la messagerie impossible : ${getUserFacingError(failure)}`)
      setLoading(false)
      return
    }
    setFollowing(followsResult.data ?? [])
    setConversations(conversationsResult.data ?? [])
    setLoading(false)
  }, [activeUserId])

  const loadMessages = useCallback(async (conversationId: string) => {
    if (!activeUserId || !conversationId) return
    setLoadingMessages(true)
    setErrorMessage('')
    const { data, error } = await supabase.from('conversation_messages')
      .select('id, conversation_id, sender_id, body, voice_path, created_at, read_at, sender:profiles!conversation_messages_sender_id_fkey(username, display_name)')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(200)
      .returns<MessageRow[]>()
    if (error) {
      console.error('[SAFARI MAX] Impossible de charger les messages.', error)
      setErrorMessage(`Chargement des messages impossible : ${getUserFacingError(error)}`)
      setLoadingMessages(false)
      return
    }

    try {
      const withVoiceUrls = await Promise.all((data ?? []).map(async message => {
        if (!message.voice_path) return { ...message, voice_url: null }
        const { data: signed, error: signedError } = await supabase.storage
          .from('voice-messages')
          .createSignedUrl(message.voice_path, 3600)
        if (signedError) throw signedError
        return { ...message, voice_url: signed.signedUrl }
      }))
      setMessages(withVoiceUrls)
    } catch (error) {
      console.error('[SAFARI MAX] Impossible de lire un message vocal.', error)
      setErrorMessage(`Lecture d’un message vocal impossible : ${getUserFacingError(error)}`)
    }
    setLoadingMessages(false)
    const { error: readError } = await supabase.from('conversation_messages')
      .update({ read_at: new Date().toISOString() })
      .eq('conversation_id', conversationId)
      .neq('sender_id', activeUserId)
      .is('read_at', null)
    if (readError) {
      console.error('[SAFARI MAX] Impossible de mettre à jour les accusés de lecture.', readError)
      setErrorMessage(`Mise à jour des accusés de lecture impossible : ${getUserFacingError(readError)}`)
    }
    messageList.current?.scrollTo({ top: messageList.current.scrollHeight, behavior: 'smooth' })
  }, [activeUserId])

  useEffect(() => { void loadInbox() }, [loadInbox])

  useEffect(() => {
    if (!activeConversationId) return
    void loadMessages(activeConversationId)
    const messageChannel = supabase
      .channel(`conversation-${activeConversationId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'conversation_messages',
        filter: `conversation_id=eq.${activeConversationId}`,
      }, () => { void loadMessages(activeConversationId) })
      .subscribe()
    const inboxChannel = supabase
      .channel('safari-inbox-updates')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, () => { void loadInbox() })
      .subscribe()
    return () => {
      void supabase.removeChannel(messageChannel)
      void supabase.removeChannel(inboxChannel)
    }
  }, [activeConversationId, loadInbox, loadMessages])

  useEffect(() => () => {
    voiceStream.current?.getTracks().forEach(track => track.stop())
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }, [])

  const startConversation = async (friendId: string) => {
    if (!activeUserId) return
    const existing = conversations.find(conversation =>
      (conversation.participant_one === activeUserId && conversation.participant_two === friendId)
      || (conversation.participant_two === activeUserId && conversation.participant_one === friendId),
    )
    if (existing) {
      setActiveConversationId(existing.id)
      return
    }
    if (startingConversationId) return

    setErrorMessage('')
    setStartingConversationId(friendId)
    const findConversation = async () => supabase.from('conversations')
      .select('id, participant_one, participant_two, updated_at, one:profiles!conversations_participant_one_fkey(id, username, display_name, avatar_path), two:profiles!conversations_participant_two_fkey(id, username, display_name, avatar_path)')
      .or(`and(participant_one.eq.${activeUserId},participant_two.eq.${friendId}),and(participant_one.eq.${friendId},participant_two.eq.${activeUserId})`)
      .maybeSingle()
      .returns<ConversationRow>()

    try {
      const { data: existingConversation, error: lookupError } = await findConversation()
      if (lookupError) throw lookupError
      if (existingConversation) {
        setConversations(current => current.some(item => item.id === existingConversation.id)
          ? current
          : [existingConversation, ...current])
        setActiveConversationId(existingConversation.id)
        return
      }

      const { data, error } = await supabase.from('conversations').insert({
        created_by: activeUserId,
        participant_one: activeUserId,
        participant_two: friendId,
      }).select('id').single()
      if (error) {
        if (error.code === '23505') {
          const { data: concurrentConversation, error: concurrentLookupError } = await findConversation()
          if (concurrentLookupError) throw concurrentLookupError
          if (concurrentConversation) {
            setConversations(current => current.some(item => item.id === concurrentConversation.id)
              ? current
              : [concurrentConversation, ...current])
            setActiveConversationId(concurrentConversation.id)
            return
          }
        }
        throw error
      }

      const followedUser = following.find(row => row.followed_id === friendId)?.followed
      if (!followedUser) throw new Error('Le profil suivi est introuvable.')
      setConversations(current => [{
        id: data.id,
        participant_one: activeUserId,
        participant_two: friendId,
        updated_at: new Date().toISOString(),
        one: null,
        two: followedUser,
      }, ...current])
      setActiveConversationId(data.id)
      void loadInbox()
    } catch (error) {
      console.error('[SAFARI MAX] Impossible d’ouvrir une conversation.', error)
      setErrorMessage(`Ouverture de la conversation impossible : ${getUserFacingError(error)} Réessayez dans quelques instants.`)
    } finally {
      setStartingConversationId('')
    }
  }

  const sendMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!activeUserId || !activeConversationId || !draft.trim()) return
    setSending(true)
    setErrorMessage('')
    const { error } = await supabase.from('conversation_messages').insert({
      conversation_id: activeConversationId,
      sender_id: activeUserId,
      body: draft.trim(),
    })
    if (error) {
      console.error('[SAFARI MAX] Impossible d’envoyer le message.', error)
      setErrorMessage(`Envoi du message impossible : ${getUserFacingError(error)}`)
    }
    else {
      setDraft('')
      await loadMessages(activeConversationId)
      await loadInbox()
    }
    setSending(false)
  }

  const sendVoiceMessage = async (blob: Blob, type: string) => {
    if (!activeUserId || !activeConversationId) return
    const extension = type === 'audio/mp4' ? 'm4a' : type === 'audio/ogg' ? 'ogg' : 'webm'
    const path = `${activeConversationId}/${activeUserId}/${crypto.randomUUID()}.${extension}`
    const { error: uploadError } = await supabase.storage.from('voice-messages').upload(path, blob, {
      contentType: type,
      upsert: false,
    })
    if (uploadError) {
      console.error('[SAFARI MAX] Impossible d’envoyer le vocal.', uploadError)
      setErrorMessage(`Envoi du vocal impossible : ${getUserFacingError(uploadError)}`)
      return
    }
    const { error } = await supabase.from('conversation_messages').insert({
      conversation_id: activeConversationId,
      sender_id: activeUserId,
      body: '',
      voice_path: path,
    })
    if (error) {
      const { error: cleanupError } = await supabase.storage.from('voice-messages').remove([path])
      console.error('[SAFARI MAX] Impossible d’enregistrer le vocal.', error)
      if (cleanupError) console.error('[SAFARI MAX] Impossible de nettoyer le vocal.', cleanupError)
      setErrorMessage(`Enregistrement du vocal impossible : ${getUserFacingError(error)}${cleanupError ? ` Nettoyage impossible : ${getUserFacingError(cleanupError)}` : ''}`)
      return
    }
    await loadMessages(activeConversationId)
    await loadInbox()
  }

  const startVoiceRecording = async () => {
    setErrorMessage('')
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMessage('L’enregistrement vocal nécessite un navigateur compatible et HTTPS.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      voiceStream.current = stream
      const mimeType = ['audio/webm', 'audio/ogg', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type))
      const activeRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      recorder.current = activeRecorder
      voiceChunks.current = []
      activeRecorder.ondataavailable = event => {
        if (event.data.size) voiceChunks.current.push(event.data)
      }
      activeRecorder.onerror = () => setErrorMessage('Une erreur a interrompu l’enregistrement vocal.')
      activeRecorder.onstop = () => {
        const type = activeRecorder.mimeType.split(';')[0] || 'audio/webm'
        const voiceBlob = new Blob(voiceChunks.current, { type })
        stream.getTracks().forEach(track => track.stop())
        voiceStream.current = null
        setRecordingVoice(false)
        if (voiceBlob.size > 20 * 1024 * 1024) {
          setErrorMessage('Le message vocal dépasse la limite de 20 Mo.')
          return
        }
        if (voiceBlob.size) void sendVoiceMessage(voiceBlob, type)
        else setErrorMessage('Le message vocal est vide.')
      }
      activeRecorder.start()
      setRecordingVoice(true)
    } catch (error) {
      setErrorMessage(`Accès au microphone impossible : ${getUserFacingError(error)}`)
    }
  }

  const stopVoiceRecording = () => {
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }

  if (!session) {
    return <div className="page-content"><div className="empty-state"><h2>Messagerie SAFARI MAX</h2><p>Connectez-vous pour discuter avec les créateurs que vous suivez.</p><button className="btn-gold" onClick={onRequestAuth}>Se connecter</button></div></div>
  }

  return (
    <div className="page-content inbox-page">
      <header className="page-title"><div><span className="eyebrow">SAFARI SOCIAL</span><h1>Boîte de <em>réception</em></h1><p>Conversations privées avec vos abonnements.</p></div></header>
      {errorMessage && <p className="social-alert" role="alert">{errorMessage}</p>}
      {loading ? <div className="empty-state"><p>Chargement des conversations…</p></div> : <div className="inbox-layout">
        <aside className={`inbox-sidebar ${activeConversationId ? 'inbox-sidebar-hidden-mobile' : ''}`}>
          <h2>Messages</h2>
          {conversations.map(conversation => {
            const user = conversation.participant_one === activeUserId ? conversation.two : conversation.one
            return <button className={`inbox-conversation ${activeConversationId === conversation.id ? 'active' : ''}`} key={conversation.id} onClick={() => setActiveConversationId(conversation.id)}>
              <span className="inbox-avatar">{user?.display_name.slice(0, 1).toUpperCase() ?? 'U'}</span>
              <span><b>{user?.display_name ?? 'Utilisateur'}</b><small>@{user?.username ?? 'membre'}</small></span>
            </button>
          })}
          <h3>Créateurs suivis</h3>
          {following.length === 0 && <p className="admin-empty">Suivez un créateur pour commencer une conversation.</p>}
          {following.map(row => row.followed && <button className="inbox-conversation" key={row.followed_id} disabled={Boolean(startingConversationId)} onClick={() => { void startConversation(row.followed_id) }}>
            <span className="inbox-avatar">{row.followed.display_name.slice(0, 1).toUpperCase()}</span>
            <span><b>{row.followed.display_name}</b><small>{startingConversationId === row.followed_id ? 'Ouverture…' : `@${row.followed.username ?? 'membre'}`}</small></span><UserPlus size={15}/>
          </button>)}
        </aside>
        <section className={`inbox-chat ${activeConversationId ? 'inbox-chat-active' : ''}`}>
          {activeConversation ? <>
            <header className="inbox-chat-header">
              <button className="inbox-back" onClick={() => setActiveConversationId('')}><X size={17}/></button>
              <b>{contact?.display_name ?? 'Conversation'}</b><small>@{contact?.username ?? 'membre'}</small>
            </header>
            <div className="message-list" ref={messageList}>
              {loadingMessages ? <p>Chargement des messages…</p> : messages.map(message => (
                <article className={`message-bubble ${message.sender_id === activeUserId ? 'mine' : ''}`} key={message.id}>
                  {message.body && <p>{message.body}</p>}
                  {message.voice_url && <audio controls preload="none" src={message.voice_url}>Votre navigateur ne lit pas cet audio.</audio>}
                  <small>{new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{message.sender_id === activeUserId && message.read_at ? ' · Lu' : ''}</small>
                </article>
              ))}
            </div>
            <form className="message-compose" onSubmit={sendMessage}>
              <input value={draft} onChange={event => setDraft(event.target.value)} maxLength={4000} placeholder="Écrire un message…" aria-label="Message"/>
              <button className="voice-record-button" type="button" disabled={sending || recordingVoice} onClick={() => { void startVoiceRecording() }} aria-label="Enregistrer un message vocal"><Mic size={19}/></button>
              {recordingVoice && <button className="btn-danger" type="button" onClick={stopVoiceRecording}>Arrêter et envoyer</button>}
              <button className="btn-gold" type="submit" disabled={sending || !draft.trim()} aria-label="Envoyer"><Send size={17}/></button>
            </form>
          </> : <div className="empty-state"><h2>Vos conversations</h2><p>Sélectionnez une conversation ou écrivez à un créateur que vous suivez.</p></div>}
        </section>
      </div>}
    </div>
  )
}
