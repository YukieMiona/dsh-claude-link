/**
 * Read the messages other Claude sessions sent to a session.
 *
 * The CLI answers such a message in the session's own stream, but it never
 * streams the message. It writes it to the session's transcript, in one of two
 * forms (read off CLI 2.1.358, 2026-12-27; the layout is not documented):
 *
 *   {"type":"user","origin":{"kind":"peer",...}}                 the session was idle
 *   {"type":"attachment","attachment":{"origin":{...}}}          a turn was running
 *
 * If the layout changes, the reader finds no message and the page shows the
 * general label, as before.
 */
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readNewLines, type TranscriptFile } from './workflow-transcripts.ts'

export interface PeerMessage {
  /** The name of the sending session. A session of this plugin is named by its DSH id. */
  readonly from: string
  readonly text: string
}

interface Followed {
  /** Lines written before this are history, also in a file that a fork copied. */
  readonly since: number
  file?: TranscriptFile | undefined
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

/** The message in one transcript line, if another session sent it. A subagent's
 *  report has the same origin kind; its own card shows it. */
export function peerMessageOf(line: unknown, since = 0): PeerMessage | undefined {
  const row = record(line)
  if (row === undefined || row.isSidechain === true) return undefined
  const origin = record(row.type === 'attachment' ? record(row.attachment)?.origin : row.type === 'user' ? row.origin : undefined)
  if (origin?.kind !== 'peer' || origin.senderTaskId !== undefined || origin.handback !== undefined) return undefined
  if (typeof origin.body !== 'string' || origin.body.trim() === '') return undefined
  if (typeof row.timestamp !== 'string' || !(Date.parse(row.timestamp) >= since)) return undefined
  const from = typeof origin.name === 'string' && origin.name !== '' ? origin.name : origin.from
  return { from: typeof from === 'string' && from !== '' ? from : 'unknown', text: origin.body }
}

export class PeerMessages {
  readonly #projects: string
  readonly #followed = new Map<string, Followed>()

  constructor(configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')) {
    this.#projects = join(configDir, 'projects')
  }

  /** Follow a session's transcript from its present end. A second call goes on
   *  where the last read ended, unless a new process runs the session. */
  async follow(claudeSessionId: string, newProcess = false): Promise<void> {
    if (!newProcess && this.#followed.has(claudeSessionId)) return
    const followed: Followed = { since: Date.now() }
    this.#followed.set(claudeSessionId, followed)
    followed.file = await this.#find(claudeSessionId, true)
  }

  /** The messages that arrived since the last read, or undefined when the
   *  session has no transcript here. */
  async read(claudeSessionId: string): Promise<PeerMessage[] | undefined> {
    const followed = this.#followed.get(claudeSessionId)
    if (followed === undefined) return undefined
    followed.file ??= await this.#find(claudeSessionId, false)
    if (followed.file === undefined) return undefined
    const messages: PeerMessage[] = []
    for (;;) {
      const before = followed.file.offset
      const lines = await readNewLines(followed.file, line => line.includes('"peer"')).catch(() => [])
      for (const line of lines) {
        const message = peerMessageOf(line, followed.since)
        if (message !== undefined) messages.push(message)
      }
      if (followed.file.offset === before) return messages
    }
  }

  /** The transcript is named by the session id, under a folder named after the
   *  working directory; the session id alone finds it. */
  async #find(claudeSessionId: string, atEnd: boolean): Promise<TranscriptFile | undefined> {
    for (const project of await readdir(this.#projects).catch(() => [] as string[])) {
      const path = join(this.#projects, project, `${claudeSessionId}.jsonl`)
      const size = await stat(path).then(info => (info.isFile() ? info.size : undefined), () => undefined)
      if (size !== undefined) return { path, offset: atEnd ? size : 0 }
    }
    return undefined
  }
}
