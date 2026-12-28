// Says once that a task ended, in the session that started it. What is watched is in the plugin's
// storage, so it goes on after a restart; OpenCode ending ends it.
import { createHash } from "node:crypto"
import { setTimeout as sleep } from "node:timers/promises"
import { json } from "./cli.js"
import { FINAL, report } from "./flow.js"

const PREFIX = "watch:"
const GIVE_UP_MS = 7 * 24 * 60 * 60_000
const ADOPT_MS = 60_000
const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

/** The tasks this process watches: OpenCode may load the plugin once for each open directory. */
const watching = new Set()

/**
 * The id of the note about one state of a task, the same in every process that writes it, so that
 * OpenCode adds it once. It sorts by `at`, as OpenCode's own ids do.
 * @param {string} sessionID @param {string} task @param {string} state @param {number} at
 */
export function messageID(sessionID, task, state, at) {
  const time = (BigInt(at) * 0x1000n) & 0xffffffffffffn
  const digest = createHash("sha256").update([sessionID, task, state, at].join("\n")).digest()
  const random = Array.from(digest.subarray(0, 14), (byte) => BASE62[byte % 62]).join("")
  return `msg_${time.toString(16).padStart(12, "0")}${random}`
}

/** How the states of an unfinished task are called. */
const LIVE = new Map([
  ["pending", "queued"],
  ["claimed", "running"],
  ["running", "running"],
  ["suspended", "on hold"],
])

/**
 * @typedef {object} Record
 * @property {string} task
 * @property {string} sessionID
 * @property {string} cwd
 * @property {number} since
 * @property {string} [title]
 * @property {boolean} [held] The note that it is on hold was posted.
 * @property {string} [project] OpenCode's id of the repository it was started from.
 * @property {string} [status] As last read.
 *
 * @param {import("./types.js").Context} ctx
 * @param {(sessionID: string, outcome: import("./flow.js").Outcome, id: string) => Promise<unknown>} post
 * @param {{ signal: AbortSignal, pollMs?: number, changed?: () => void }} options
 */
export function watcher(ctx, post, { signal, pollMs, changed = () => {} }) {
  /** Often at first, then once a minute; after failures less and less often, up to five minutes. */
  const pause = (/** @type {number} */ polls, /** @type {number} */ failures) => {
    if (pollMs) return pollMs
    if (failures > 0) return Math.min(5000 * 2 ** Math.min(failures, 6), 5 * 60_000)
    return polls < 6 ? 5000 : polls < 20 ? 15_000 : 60_000
  }

  /** @param {Record} record @param {import("./flow.js").Outcome} outcome @param {string} id */
  async function tell(record, outcome, id) {
    try {
      await post(record.sessionID, outcome, id)
    } catch (error) {
      // A removed session takes its note with it.
      if (await ctx.session.get({ sessionID: record.sessionID }).catch(() => undefined)) throw error
    }
  }

  /** @param {string} key */
  async function forget(key) {
    await ctx.storage.remove(key)
    changed()
  }

  /** The stored records. */
  async function records() {
    const found = []
    let after
    do {
      const page = await ctx.storage.scan({ prefix: PREFIX, after, limit: 100 })
      found.push(...page.entries.map((entry) => /** @type {Record} */ (entry.value)))
      after = page.next
    } while (after)
    return found
  }

  /** @param {string} task @param {string} cwd */
  async function loop(task, cwd) {
    const key = PREFIX + task
    for (let polls = 0, failures = 0; !signal.aborted; polls++) {
      await sleep(pause(polls, failures), undefined, { signal, ref: false })
      const record = /** @type {Record | undefined} */ (await ctx.storage.get(key))
      // Another instance ended it and dropped the record.
      if (!record) return changed()
      if (Date.now() - record.since > GIVE_UP_MS) return forget(key)
      try {
        const { doc } = await json(["cloud", "show", "--json", task], { cwd, anywhere: true, signal })
        if (doc.reason === "task_not_found") return forget(key)
        if (doc.status !== "ok") {
          failures++
          continue
        }
        failures = 0
        const status = String(doc.task_status)
        if (!FINAL.has(status)) {
          if (status === "suspended" && !record.held) {
            await tell(record, report(doc, record.title), messageID(record.sessionID, task, status, record.since))
          }
          const latest = /** @type {Record | undefined} */ (await ctx.storage.get(key))
          if (latest && latest.status !== status) {
            await ctx.storage.set(key, { ...latest, status, held: latest.held || status === "suspended" })
            changed()
          }
          continue
        }
        const at = Date.parse(String(doc.completed_at)) || record.since
        await tell(record, report(doc, record.title), messageID(record.sessionID, task, "ended", at))
        return forget(key)
      } catch {
        failures++
      }
    }
  }

  /** @param {Record} record */
  function follow(record) {
    if (signal.aborted || watching.has(record.task)) return
    watching.add(record.task)
    void loop(record.task, record.cwd)
      .catch(() => {})
      .finally(() => watching.delete(record.task))
  }

  /** Follow what is stored and followed by nobody: after a restart, or after another instance ended. */
  async function adopt() {
    for (const record of await records()) follow(record)
  }

  const again = setInterval(() => void adopt().catch(() => {}), ADOPT_MS)
  again.unref()
  signal.addEventListener("abort", () => clearInterval(again), { once: true })

  return {
    adopt,
    /** @param {Record} record */
    async add(record) {
      await ctx.storage.set(PREFIX + record.task, record)
      follow(record)
      changed()
    },
    /** The unfinished tasks of one repository, newest first. @param {string | undefined} project */
    async live(project) {
      const found = await records()
      return found
        .filter((record) => project && record.project === project && LIVE.has(record.status ?? ""))
        .sort((a, b) => b.since - a.since)
        .map((record) => ({ state: LIVE.get(record.status ?? "") ?? "", title: record.title || "task" }))
    },
  }
}
