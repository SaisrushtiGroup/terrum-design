'use client'

import { usePascalI18n } from '@pascal-app/core'
import { useEditor } from '@pascal-app/editor'
import { Plus, Trash2 } from 'lucide-react'
import { useChatWorkspace } from './chat-context'

export function ChatMenuActions() {
  const i18n = usePascalI18n()
  const { startNewThread } = useChatWorkspace()
  const label = i18n._({ id: 'app.sceneLoader.newChat', message: 'New chat' })

  return (
    <button
      aria-label={label}
      className="flex h-7 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-hidden transition-colors duration-200 hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground/50 focus-visible:outline-solid focus-visible:-outline-offset-2"
      onClick={(e) => {
        e.stopPropagation()
        startNewThread()
        useEditor.getState().setActiveSidebarPanel('chat')
      }}
      title={label}
      type="button"
    >
      <Plus className="size-3.5" />
    </button>
  )
}

export function ChatThreadList() {
  const i18n = usePascalI18n()
  const { threads, activeThreadId, selectThread, deleteThread } = useChatWorkspace()
  if (threads.length === 0) return null

  const deleteLabel = i18n._({ id: 'app.sceneLoader.deleteChat', message: 'Delete chat' })

  return (
    <>
      {threads.map((thread) => {
        const isActive = thread.id === activeThreadId
        return (
          <div
            className="group/thread relative ml-[30px] flex h-8 shrink-0 items-center gap-1 rounded-xl pr-1 pl-3"
            key={thread.id}
          >
            <button
              aria-current={isActive ? 'page' : undefined}
              className={
                isActive
                  ? "min-w-0 flex-1 text-left font-medium text-[13px] text-foreground outline-hidden before:absolute before:top-2 before:-left-[10px] before:h-4 before:w-px before:rounded-full before:bg-foreground before:content-['']"
                  : 'min-w-0 flex-1 text-left text-[13px] text-muted-foreground outline-hidden transition-colors duration-200 hover:text-foreground'
              }
              onClick={() => {
                void selectThread(thread.id)
                useEditor.getState().setActiveSidebarPanel('chat')
              }}
              title={thread.title}
              type="button"
            >
              <span className="block truncate">{thread.title}</span>
            </button>
            <button
              aria-label={i18n._({
                id: 'app.sceneLoader.deleteChatNamed',
                message: 'Delete {title}',
                values: { title: thread.title },
              })}
              className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/thread:opacity-100"
              onClick={(e) => {
                e.stopPropagation()
                void deleteThread(thread.id)
              }}
              title={deleteLabel}
              type="button"
            >
              <Trash2 className="size-3" />
            </button>
          </div>
        )
      })}
    </>
  )
}
