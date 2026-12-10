'use client'

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  type ChatEffort,
  type ChatMode,
  type ChatThreadMeta,
  type ChatToolMetadata,
  DEFAULT_CHAT_EFFORT,
  DEFAULT_CHAT_MODE,
  type PascalChatUIMessage,
} from '@/lib/chat-types'

interface ChatWorkspaceContextValue {
  sceneId: string
  threads: ChatThreadMeta[]
  toolCatalog: Record<string, ChatToolMetadata>
  activeThreadId: string | null
  activeThread: ChatThreadMeta | null
  activeMessages: PascalChatUIMessage[]
  isLoadingThreads: boolean
  isLoadingMessages: boolean
  selectThread: (threadId: string) => Promise<void>
  startNewThread: () => void
  createThread: (opts?: {
    title?: string
    mode?: ChatMode
    effort?: ChatEffort
  }) => Promise<ChatThreadMeta | null>
  renameThread: (threadId: string, title: string) => Promise<ChatThreadMeta | null>
  deleteThread: (threadId: string) => Promise<void>
  refreshThread: (threadId: string) => Promise<void>
  setActiveMessagesForThread: (threadId: string, messages: PascalChatUIMessage[]) => void
}

const ChatWorkspaceContext = createContext<ChatWorkspaceContextValue | null>(null)

export function useChatWorkspace(): ChatWorkspaceContextValue {
  const ctx = useContext(ChatWorkspaceContext)
  if (!ctx) {
    throw new Error('useChatWorkspace must be used within ChatWorkspaceProvider')
  }
  return ctx
}

export function ChatWorkspaceProvider({
  sceneId,
  children,
}: {
  sceneId: string
  children: ReactNode
}) {
  const [threads, setThreads] = useState<ChatThreadMeta[]>([])
  const [toolCatalog, setToolCatalog] = useState<Record<string, ChatToolMetadata>>({})
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [messagesByThread, setMessagesByThread] = useState<Record<string, PascalChatUIMessage[]>>(
    {},
  )
  const [isLoadingThreads, setIsLoadingThreads] = useState(true)
  const [isLoadingMessages, setIsLoadingMessages] = useState(false)
  const activeThreadIdRef = useRef<string | null>(null)
  activeThreadIdRef.current = activeThreadId

  const loadThreadMessages = useCallback(
    async (threadId: string): Promise<ChatThreadMeta | null> => {
      setIsLoadingMessages(true)
      try {
        const res = await fetch(
          `/api/scenes/${encodeURIComponent(sceneId)}/chats/${encodeURIComponent(threadId)}`,
        )
        if (!res.ok) return null
        const data = (await res.json()) as {
          chat: ChatThreadMeta & { messages: PascalChatUIMessage[] }
        }
        const { messages, ...meta } = data.chat
        setMessagesByThread((prev) => ({ ...prev, [threadId]: messages }))
        setThreads((prev) => {
          const exists = prev.some((t) => t.id === meta.id)
          return exists ? prev.map((t) => (t.id === meta.id ? meta : t)) : [meta, ...prev]
        })
        return meta
      } finally {
        setIsLoadingMessages(false)
      }
    },
    [sceneId],
  )

  useEffect(() => {
    let cancelled = false
    setIsLoadingThreads(true)
    setThreads([])
    setActiveThreadId(null)
    setMessagesByThread({})

    void (async () => {
      try {
        const res = await fetch(`/api/scenes/${encodeURIComponent(sceneId)}/chats`)
        if (!res.ok || cancelled) return
        const data = (await res.json()) as {
          chats: ChatThreadMeta[]
          toolCatalog?: Record<string, ChatToolMetadata>
        }
        if (cancelled) return
        setThreads(data.chats)
        if (data.toolCatalog) {
          setToolCatalog(data.toolCatalog)
        }
        const first = data.chats[0]
        if (first) {
          setActiveThreadId(first.id)
          await loadThreadMessages(first.id)
        }
      } finally {
        if (!cancelled) setIsLoadingThreads(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [sceneId, loadThreadMessages])

  const selectThread = useCallback(
    async (threadId: string) => {
      setActiveThreadId(threadId)
      if (!messagesByThread[threadId]) {
        await loadThreadMessages(threadId)
      }
    },
    [messagesByThread, loadThreadMessages],
  )

  const startNewThread = useCallback(() => {
    setActiveThreadId(null)
  }, [])

  const createThread = useCallback(
    async (opts?: {
      title?: string
      mode?: ChatMode
      effort?: ChatEffort
    }): Promise<ChatThreadMeta | null> => {
      const res = await fetch(`/api/scenes/${encodeURIComponent(sceneId)}/chats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: opts?.title,
          mode: opts?.mode ?? DEFAULT_CHAT_MODE,
          effort: opts?.effort ?? DEFAULT_CHAT_EFFORT,
        }),
      })
      if (!res.ok) return null
      const data = (await res.json()) as { chat: ChatThreadMeta }
      setMessagesByThread((prev) => ({ ...prev, [data.chat.id]: [] }))
      setThreads((prev) => [data.chat, ...prev])
      setActiveThreadId(data.chat.id)
      return data.chat
    },
    [sceneId],
  )

  const renameThread = useCallback(
    async (threadId: string, title: string): Promise<ChatThreadMeta | null> => {
      const trimmed = title.replace(/\s+/g, ' ').trim()
      if (!trimmed) return null
      const res = await fetch(
        `/api/scenes/${encodeURIComponent(sceneId)}/chats/${encodeURIComponent(threadId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: trimmed }),
        },
      )
      if (!res.ok) return null
      const data = (await res.json()) as { chat: ChatThreadMeta }
      setThreads((prev) => prev.map((t) => (t.id === data.chat.id ? data.chat : t)))
      return data.chat
    },
    [sceneId],
  )

  const deleteThread = useCallback(
    async (threadId: string) => {
      const res = await fetch(
        `/api/scenes/${encodeURIComponent(sceneId)}/chats/${encodeURIComponent(threadId)}`,
        { method: 'DELETE' },
      )
      if (!res.ok) return
      setThreads((prev) => {
        const next = prev.filter((t) => t.id !== threadId)
        if (activeThreadIdRef.current === threadId) {
          const fallback = next[0]?.id ?? null
          setActiveThreadId(fallback)
          if (fallback && !messagesByThread[fallback]) {
            void loadThreadMessages(fallback)
          }
        }
        return next
      })
      setMessagesByThread((prev) => {
        const next = { ...prev }
        delete next[threadId]
        return next
      })
    },
    [sceneId, messagesByThread, loadThreadMessages],
  )

  const refreshThread = useCallback(
    async (threadId: string) => {
      const res = await fetch(
        `/api/scenes/${encodeURIComponent(sceneId)}/chats/${encodeURIComponent(threadId)}`,
      )
      if (!res.ok) return
      const data = (await res.json()) as {
        chat: ChatThreadMeta & { messages: PascalChatUIMessage[] }
      }
      const { messages, ...meta } = data.chat
      setThreads((prev) => prev.map((t) => (t.id === meta.id ? meta : t)))
      setMessagesByThread((prev) => {
        const current = prev[threadId]
        if (
          current &&
          current.length === messages.length &&
          current[current.length - 1]?.id === messages[messages.length - 1]?.id
        ) {
          return prev
        }
        return { ...prev, [threadId]: messages }
      })
    },
    [sceneId],
  )

  const setActiveMessagesForThread = useCallback(
    (threadId: string, messages: PascalChatUIMessage[]) => {
      setMessagesByThread((prev) => ({ ...prev, [threadId]: messages }))
    },
    [],
  )

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId],
  )

  const activeMessages = useMemo(
    () => (activeThreadId ? (messagesByThread[activeThreadId] ?? []) : []),
    [activeThreadId, messagesByThread],
  )

  const value = useMemo<ChatWorkspaceContextValue>(
    () => ({
      sceneId,
      threads,
      toolCatalog,
      activeThreadId,
      activeThread,
      activeMessages,
      isLoadingThreads,
      isLoadingMessages,
      selectThread,
      startNewThread,
      createThread,
      renameThread,
      deleteThread,
      refreshThread,
      setActiveMessagesForThread,
    }),
    [
      sceneId,
      threads,
      toolCatalog,
      activeThreadId,
      activeThread,
      activeMessages,
      isLoadingThreads,
      isLoadingMessages,
      selectThread,
      startNewThread,
      createThread,
      renameThread,
      deleteThread,
      refreshThread,
      setActiveMessagesForThread,
    ],
  )

  return <ChatWorkspaceContext.Provider value={value}>{children}</ChatWorkspaceContext.Provider>
}
