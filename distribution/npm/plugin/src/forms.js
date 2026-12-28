// A question to the person, as an OpenCode form. Only a client can answer it: the agent cannot.
import { setTimeout as sleep } from "node:timers/promises"

export const FORM_TIMEOUT_MS = 10 * 60_000

/**
 * @typedef {{ value: string, label: string, description?: string }} Option
 * @typedef {{ answer: string } | { ended: "cancelled" | "timeout" | "aborted" | "resolved" }} Reply
 */

/**
 * Ask one question. The first option is preselected, so a permission question puts the refusal
 * first. `until` ends the wait without an answer, when what the person was asked to do is done.
 *
 * @param {import("./types.js").Context} ctx
 * @param {string} sessionID
 * @param {{ title: string, question: string, options: Option[] }} form
 * @param {{ signal: AbortSignal, deadline?: number, until?: Promise<unknown>, pollMs?: number }} wait
 * @returns {Promise<Reply>}
 */
export async function ask(ctx, sessionID, { title, question, options }, { signal, deadline, until, pollMs = 300 }) {
  if (signal.aborted) return { ended: "aborted" }
  const end = deadline ?? Date.now() + FORM_TIMEOUT_MS
  const created = await ctx.session.form.create({
    sessionID,
    title,
    fields: [{ key: "answer", type: "string", description: question, required: true, custom: false, options }],
  })
  const formID = created.id
  const cancel = () => ctx.session.form.cancel({ sessionID, formID }).catch(() => {})
  let resolved = false
  void until?.then(
    () => (resolved = true),
    () => (resolved = true),
  )
  for (;;) {
    const { state } = await ctx.session.form.get({ sessionID, formID })
    if (state.status === "answered") return { answer: String(state.answer.answer) }
    if (state.status === "cancelled") return { ended: "cancelled" }
    const ended = signal.aborted ? "aborted" : resolved ? "resolved" : Date.now() > end ? "timeout" : undefined
    if (ended) {
      await cancel()
      return { ended }
    }
    await sleep(pollMs, undefined, { signal }).catch(() => {})
  }
}
