import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import * as path from 'node:path'
import { resolveDefaultDatabasePath } from '@pascal-app/mcp/storage'
import {
  CHAT_EFFORTS,
  CHAT_MODES,
  type ChatEffort,
  type ChatMode,
  type ChatThreadMeta,
  type ChatThreadWithMessages,
  DEFAULT_CHAT_EFFORT,
  DEFAULT_CHAT_MODE,
  DEFAULT_THREAD_TITLE,
  deriveThreadTitleFromMessage,
  type PascalChatUIMessage,
} from './chat-types'
import { openSqliteDatabase, type SqliteDatabase } from './sqlite-driver'

const THREAD_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

interface ThreadRow {
  id: string
  scene_id: string
  title: string
  mode: string
  effort: string
  created_at: string
  updated_at: string
}

interface MessageRow {
  message_json: string
}

export function resolveChatDatabasePath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.PASCAL_CHAT_DB_PATH && env.PASCAL_CHAT_DB_PATH.length > 0) {
    return env.PASCAL_CHAT_DB_PATH
  }
  return path.join(path.dirname(resolveDefaultDatabasePath(env)), 'chats.db')
}

function normalizeMode(value: string): ChatMode {
  return (CHAT_MODES as readonly string[]).includes(value) ? (value as ChatMode) : DEFAULT_CHAT_MODE
}

function normalizeEffort(value: string): ChatEffort {
  return (CHAT_EFFORTS as readonly string[]).includes(value)
    ? (value as ChatEffort)
    : DEFAULT_CHAT_EFFORT
}

function normalizeTitle(title: string | undefined): string {
  const trimmed = (title ?? '').replace(/\s+/g, ' ').trim()
  if (!trimmed) return DEFAULT_THREAD_TITLE
  return trimmed.slice(0, 200)
}

function rowToThreadMeta(row: ThreadRow): ChatThreadMeta {
  return {
    id: row.id,
    sceneId: row.scene_id,
    title: row.title,
    mode: normalizeMode(row.mode),
    effort: normalizeEffort(row.effort),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export class SqliteChatStore {
  readonly databasePath: string
  private dbPromise: Promise<SqliteDatabase> | null = null

  constructor(opts: { databasePath?: string; env?: NodeJS.ProcessEnv } = {}) {
    this.databasePath = path.resolve(opts.databasePath ?? resolveChatDatabasePath(opts.env))
  }

  private async database(): Promise<SqliteDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = (async () => {
        mkdirSync(path.dirname(this.databasePath), { recursive: true })
        const db = await openSqliteDatabase(this.databasePath)
        db.exec(`
          PRAGMA journal_mode = WAL;
          PRAGMA foreign_keys = ON;
          PRAGMA busy_timeout = 5000;

          CREATE TABLE IF NOT EXISTS chat_threads (
            id TEXT PRIMARY KEY,
            scene_id TEXT NOT NULL,
            title TEXT NOT NULL,
            mode TEXT NOT NULL DEFAULT '${DEFAULT_CHAT_MODE}',
            effort TEXT NOT NULL DEFAULT '${DEFAULT_CHAT_EFFORT}',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_chat_threads_scene_updated
            ON chat_threads(scene_id, updated_at DESC);

          CREATE TABLE IF NOT EXISTS chat_messages (
            thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
            position INTEGER NOT NULL,
            id TEXT NOT NULL,
            role TEXT NOT NULL,
            message_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (thread_id, position)
          );
        `)
        return db
      })()
    }
    return this.dbPromise
  }

  async listThreads(sceneId: string): Promise<ChatThreadMeta[]> {
    const db = await this.database()
    const rows = db
      .query(
        `SELECT id, scene_id, title, mode, effort, created_at, updated_at
         FROM chat_threads
         WHERE scene_id = ?
         ORDER BY updated_at DESC, rowid DESC`,
      )
      .all(sceneId) as ThreadRow[]
    return rows.map(rowToThreadMeta)
  }

  async createThread(opts: {
    sceneId: string
    id?: string
    title?: string
    mode?: ChatMode
    effort?: ChatEffort
  }): Promise<ChatThreadMeta> {
    const db = await this.database()
    const id = opts.id && THREAD_ID_PATTERN.test(opts.id) ? opts.id : `chat_${randomUUID()}`
    const now = new Date().toISOString()
    const title = normalizeTitle(opts.title)
    const mode = opts.mode ?? DEFAULT_CHAT_MODE
    const effort = opts.effort ?? DEFAULT_CHAT_EFFORT

    db.query(
      `INSERT INTO chat_threads (id, scene_id, title, mode, effort, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, opts.sceneId, title, mode, effort, now, now)

    return {
      id,
      sceneId: opts.sceneId,
      title,
      mode,
      effort,
      createdAt: now,
      updatedAt: now,
    }
  }

  private async selectThreadRow(
    sceneId: string,
    threadId: string,
  ): Promise<{ db: SqliteDatabase; row: ThreadRow | null }> {
    const db = await this.database()
    const row = db
      .query(
        `SELECT id, scene_id, title, mode, effort, created_at, updated_at
         FROM chat_threads
         WHERE id = ? AND scene_id = ?`,
      )
      .get(threadId, sceneId) as ThreadRow | undefined
    return { db, row: row ?? null }
  }

  private writeThreadRow(
    db: SqliteDatabase,
    opts: {
      sceneId: string
      threadId: string
      title: string
      mode: ChatMode
      effort: ChatEffort
      updatedAt: string
    },
  ): void {
    db.query(
      `UPDATE chat_threads
       SET title = ?, mode = ?, effort = ?, updated_at = ?
       WHERE id = ? AND scene_id = ?`,
    ).run(opts.title, opts.mode, opts.effort, opts.updatedAt, opts.threadId, opts.sceneId)
  }

  async getThread(sceneId: string, threadId: string): Promise<ChatThreadWithMessages | null> {
    const { db, row } = await this.selectThreadRow(sceneId, threadId)
    if (!row) return null

    const messageRows = db
      .query(
        `SELECT message_json
         FROM chat_messages
         WHERE thread_id = ?
         ORDER BY position ASC`,
      )
      .all(threadId) as MessageRow[]

    const messages: PascalChatUIMessage[] = []
    for (const messageRow of messageRows) {
      try {
        messages.push(JSON.parse(messageRow.message_json) as PascalChatUIMessage)
      } catch {
        // Ignore malformed historical entries instead of breaking thread loads.
      }
    }

    return {
      ...rowToThreadMeta(row),
      messages,
    }
  }

  async updateThread(
    sceneId: string,
    threadId: string,
    patch: { title?: string; mode?: ChatMode; effort?: ChatEffort },
  ): Promise<ChatThreadMeta | null> {
    const { db, row: existing } = await this.selectThreadRow(sceneId, threadId)
    if (!existing) return null

    const nextTitle = patch.title !== undefined ? normalizeTitle(patch.title) : existing.title
    const nextMode = patch.mode ?? normalizeMode(existing.mode)
    const nextEffort = patch.effort ?? normalizeEffort(existing.effort)
    const now = new Date().toISOString()

    this.writeThreadRow(db, {
      sceneId,
      threadId,
      title: nextTitle,
      mode: nextMode,
      effort: nextEffort,
      updatedAt: now,
    })

    return {
      id: existing.id,
      sceneId: existing.scene_id,
      title: nextTitle,
      mode: nextMode,
      effort: nextEffort,
      createdAt: existing.created_at,
      updatedAt: now,
    }
  }

  async deleteThread(sceneId: string, threadId: string): Promise<boolean> {
    const db = await this.database()
    const res = db
      .query('DELETE FROM chat_threads WHERE id = ? AND scene_id = ?')
      .run(threadId, sceneId)
    return res.changes > 0
  }

  async deleteThreadsForScene(sceneId: string): Promise<void> {
    const db = await this.database()
    db.query('DELETE FROM chat_threads WHERE scene_id = ?').run(sceneId)
  }

  async saveMessages(
    sceneId: string,
    threadId: string,
    messages: PascalChatUIMessage[],
    opts: { mode?: ChatMode; effort?: ChatEffort } = {},
  ): Promise<ChatThreadMeta | null> {
    const { db, row: existing } = await this.selectThreadRow(sceneId, threadId)
    if (!existing) return null

    const now = new Date().toISOString()
    let nextTitle = existing.title
    if (existing.title === DEFAULT_THREAD_TITLE) {
      const firstUser = messages.find((m) => m.role === 'user')
      if (firstUser) {
        nextTitle = deriveThreadTitleFromMessage(firstUser)
      }
    }
    const nextMode = opts.mode ?? normalizeMode(existing.mode)
    const nextEffort = opts.effort ?? normalizeEffort(existing.effort)

    db.exec('BEGIN IMMEDIATE')
    try {
      db.query('DELETE FROM chat_messages WHERE thread_id = ?').run(threadId)
      const insert = db.query(
        `INSERT INTO chat_messages (thread_id, position, id, role, message_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      messages.forEach((message, position) => {
        insert.run(threadId, position, message.id, message.role, JSON.stringify(message), now)
      })
      this.writeThreadRow(db, {
        sceneId,
        threadId,
        title: nextTitle,
        mode: nextMode,
        effort: nextEffort,
        updatedAt: now,
      })
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }

    return {
      id: existing.id,
      sceneId: existing.scene_id,
      title: nextTitle,
      mode: nextMode,
      effort: nextEffort,
      createdAt: existing.created_at,
      updatedAt: now,
    }
  }
}

let cachedChatStore: SqliteChatStore | null = null

export function getChatStore(): SqliteChatStore {
  if (!cachedChatStore) {
    cachedChatStore = new SqliteChatStore()
  }
  return cachedChatStore
}

export function __resetChatStoreForTests(store?: SqliteChatStore): void {
  cachedChatStore = store ?? null
}
