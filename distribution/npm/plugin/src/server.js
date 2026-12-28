// The server half of the plugin: the /cloud command and the forkline_cloud tool. It works in every
// OpenCode client, since both run in the server.
import { Aborted, CliError, json } from "./cli.js"
import * as flow from "./flow.js"
import { ask } from "./forms.js"
import { clean, forModel, line } from "./text.js"
import { RPC } from "./rpc.js"
import { watcher } from "./watch.js"

/** The oldest release the end-to-end script passes on. */
const MINIMUM = "2.4.5"
const BRIEF_LIMIT = 8000
/** What the confirmation form and the note with the whole task are both headed. */
const BRIEF_TITLE = "Forkline: task for a runner"
/** How long a command that only reads may take before it says that it is at work. */
const SLOW_MS = 2000
const BUSY = "a task is already being started in this session, and its question is not answered yet"
const BRIEF_PROMPT = [
  "Write the brief for another coding agent that continues this work on a separate machine with a fresh",
  "clone of the repository. It cannot see this conversation. Say the goal, what is done, what remains,",
  "the decisions taken, the files that matter and how to check the result. Leave out secrets, tokens and",
  "passwords. Answer with the brief only, in plain text, in at most 600 words.",
].join(" ")
const USAGE = [
  "Forkline: /cloud continues this work on a Forkline runner.",
  "/cloud <task>              start a task",
  "/cloud                     let the agent write the task from this conversation; you confirm it",
  "/cloud list [--all]        tasks of this repository, or of all",
  "/cloud show [task]         how a task stands and what it answered",
  "/cloud open [task]         its page, where you can stop it",
  "/cloud send [task] <text>  continue a task",
  "/cloud pull [task]         fetch its branch; only ever fast-forwards",
  "                           (--switch, --branch <name>)",
  "/cloud -- <task>           send the text as the task, even if it starts with one of these words",
  "[task] is an id from /cloud list; without it, the newest from this checkout.",
].join("\n")
const HELP = ["help", "--help", "-h"]
/** A task id, or enough of its start for the CLI to know which is meant. */
const ID = /^[0-9a-f]{8}[0-9a-f-]{0,28}$/i

/**
 * @typedef {import("./types.js").Context} Context
 * @typedef {{ kind: "brief" } | { kind: "help" } | { kind: "start", prompt: string } | { kind: "word", prompt: string }
 *   | { kind: "list", all: boolean } | { kind: "show", task?: string } | { kind: "open", task?: string }
 *   | { kind: "send", task?: string, prompt: string }
 *   | { kind: "pull", task?: string, switch?: boolean, branch?: string }} Command
 */

/**
 * What the text after /cloud asks for. A subcommand word followed by a sentence is the start of a
 * task: "open a pull request that ..." is a task.
 * @param {string} input
 * @returns {Command}
 */
export function parse(input) {
  const text = input.trim()
  if (!text) return { kind: "brief" }
  if (HELP.includes(text)) return { kind: "help" }
  const [first, ...rest] = text.split(/\s+/)
  const after = text.slice(first.length).trim()
  if (first === "--") return after ? { kind: "start", prompt: after } : { kind: "brief" }
  if (first === "send") {
    const task = rest.length > 1 && ID.test(rest[0]) ? rest[0] : undefined
    const prompt = task ? after.slice(task.length).trim() : after
    return prompt && !ID.test(prompt) ? { kind: "send", task, prompt } : { kind: "help" }
  }
  // Commands the plugin does not have, on a task.
  if (["stop", "cancel", "status"].includes(first) && rest.length === 1 && ID.test(rest[0])) return { kind: "help" }
  if (first === "list" || first === "show" || first === "open" || first === "pull") {
    const command = subcommand(first, rest)
    if (command) return command
  }
  return /^[A-Za-z0-9_-]+$/.test(text) ? { kind: "word", prompt: text } : { kind: "start", prompt: text }
}

/**
 * The command `rest` completes; help for what is more likely a mistyped one; nothing for a sentence.
 * @param {"list" | "show" | "open" | "pull"} kind @param {string[]} rest
 * @returns {Command | undefined}
 */
function subcommand(kind, rest) {
  /** @type {string | undefined} */
  let task
  /** @type {string | undefined} */
  let branch
  let all = false
  let switching = false
  const unknown = []
  for (let at = 0; at < rest.length; at++) {
    const word = rest[at]
    if (kind === "list" && word === "--all") all = true
    else if (kind === "pull" && word === "--switch") switching = true
    else if (kind === "pull" && word === "--branch" && rest[at + 1]) branch = rest[++at]
    else if (kind !== "list" && !task && ID.test(word)) task = word
    else unknown.push(word)
  }
  if (unknown.length > 0) return unknown.length === 1 || rest[0].startsWith("-") ? { kind: "help" } : undefined
  if (kind === "list") return { kind, all }
  if (kind !== "pull") return { kind, task }
  return { kind, task, ...(switching && { switch: true }), ...(branch && { branch }) }
}

/**
 * The task, or its start when a form cannot hold it all: a form does not scroll.
 * @param {string} brief
 */
export function preview(brief, columns = 76, rows = 10) {
  const kept = []
  let used = 0
  for (const text of brief.split("\n")) {
    const height = Math.max(1, Math.ceil(text.length / columns))
    if (used + height > rows) {
      if (used < rows) kept.push(text.slice(0, (rows - used) * columns))
      const size = `${brief.length} characters in all, shown whole in the note above`
      return `${kept.join("\n")}…\n\nThis is only the start: ${size}.`
    }
    used += height
    kept.push(text)
  }
  return brief
}

/** A release below the minimum. Builds of another form are judged by what they offer. */
function tooOld(/** @type {string | undefined} */ version) {
  return /^\d+\.\d+\.\d+$/.test(version ?? "") && MINIMUM.localeCompare(String(version), "en", { numeric: true }) > 0
}

/** @param {Context} ctx */
export async function setup(ctx) {
  const offers = !!ctx.session?.form && !!ctx.session.generate && !!ctx.storage && !!ctx.tool
  if (!offers || tooOld(ctx.app?.version)) {
    const found = line(ctx.app?.version, 40)
    const needs = `The Forkline plugin needs OpenCode ${MINIMUM} or newer; this is ${found}. Run: opencode upgrade`
    if (!ctx.command?.transform || !ctx.session?.synthetic) throw new Error(needs)
    await ctx.command.transform((editor) =>
      editor.add({
        name: "cloud",
        description: "Run on a Forkline runner",
        execute: async ({ sessionID }) => {
          await ctx.session.synthetic({ sessionID, text: needs, description: needs, resume: false })
        },
      }),
    )
    return () => {}
  }

  const stop = new AbortController()
  const pollMs = Number(ctx.options?.pollMs) || undefined
  const slowMs = Number(ctx.options?.slowMs) || SLOW_MS
  /** Commands in progress, so that one typed twice runs once. */
  const running = new Set()
  /** Sessions with a start in progress: one question about starting at a time. */
  const starting = new Set()

  /** @param {string} sessionID @param {string} description @param {string} text @param {string} [id] */
  const note = (sessionID, description, text, id) =>
    ctx.session.synthetic({ sessionID, id, description, text, resume: false })
  /** @param {string} sessionID @param {flow.Outcome} outcome @param {string} [id] */
  const post = (sessionID, outcome, id) => note(sessionID, outcome.text, forModel(outcome.data), id)
  const say = async (/** @type {string} */ sessionID, /** @type {string} */ text) => {
    await note(sessionID, text, forModel({ note: text }))
  }

  /** @type {{ emit(name: "changed", data: {}): unknown } | undefined} */
  let events
  const changed = () => void Promise.resolve(events?.emit("changed", {})).catch(() => {})
  const watch = watcher(ctx, post, { signal: stop.signal, pollMs, changed })
  await watch.adopt().catch(() => {})
  try {
    // For the terminal's sidebar, which may be on another machine.
    const registration = await ctx.rpc?.register(RPC, {
      tasks: async () => ({ tasks: await watch.live(ctx.location.project?.id) }),
    })
    events = registration?.events
  } catch {
    // An OpenCode without plugin RPC: no sidebar, and everything else works.
  }

  /**
   * @param {string} sessionID @param {AbortSignal} signal
   * @returns {Promise<flow.Env & { parentID?: string, projectID?: string }>}
   */
  async function environment(sessionID, signal) {
    const session = await ctx.session.get({ sessionID }).catch(() => undefined)
    const cwd = session?.location?.directory
    // Never another folder: the branch of another repository could be sent from there.
    if (!cwd) throw new CliError("The folder of this session could not be read, so nothing was done.")
    const { parentID, projectID } = session
    return { ctx, sessionID, cwd, signal, pollMs, parentID, projectID, say: (text) => say(sessionID, text) }
  }

  /** Add the outcome to the session and watch the task it started. */
  async function finish(
    /** @type {flow.Env & { projectID?: string }} */ env,
    /** @type {flow.Outcome} */ outcome,
  ) {
    if (outcome.task) {
      const { task, title, state } = outcome
      const status = state === "queued" ? "pending" : state === "started" ? "running" : state
      const { sessionID, cwd, projectID: project } = env
      await watch.add({ task, sessionID, cwd, since: Date.now(), title, project, status })
    }
    await post(env.sessionID, outcome)
    return outcome
  }

  const failure = (/** @type {unknown} */ error) =>
    error instanceof CliError
      ? `Forkline: ${clean(error.message, 800)}`
      : `Forkline: something went wrong. ${line(/** @type {Error} */ (error)?.message, 300)}`

  /** A question that starts a task only on "yes". */
  async function confirmed(/** @type {flow.Env} */ env, /** @type {string} */ title, /** @type {string} */ question) {
    const reply = await ask(
      ctx,
      env.sessionID,
      {
        title,
        question,
        options: [
          { value: "stop", label: "Do not start" },
          { value: "start", label: "Start the task" },
        ],
      },
      { signal: env.signal, pollMs },
    )
    return "answer" in reply && reply.answer === "start"
  }

  const stopped = { state: "stopped", text: "Forkline: nothing was started.", data: { state: "stopped" } }

  /** Show a brief the agent wrote, and start exactly that when the person says so. */
  async function startBrief(/** @type {flow.Env} */ env, /** @type {string} */ brief) {
    await note(env.sessionID, `${BRIEF_TITLE}\n\n${brief}`, forModel({ brief }))
    if (!(await confirmed(env, BRIEF_TITLE, preview(brief)))) {
      const change = "To change it, tell the agent what to change and run /cloud again."
      return { ...stopped, text: `${stopped.text} ${change}` }
    }
    return flow.start(env, brief)
  }

  /** @param {flow.Env} env @param {Exclude<Command, { kind: "help" }>} command @returns {Promise<flow.Outcome>} */
  async function handle(env, command) {
    switch (command.kind) {
      case "start":
        return flow.start(env, command.prompt)
      case "word": {
        const question = `“${command.prompt}” is one word. Is it the whole task, not a mistyped /cloud command?`
        return (await confirmed(env, "Start a task from one word?", question)) ? flow.start(env, command.prompt) : stopped
      }
      case "brief": {
        const { text } = await ctx.session.generate({ sessionID: env.sessionID, prompt: BRIEF_PROMPT })
        const brief = clean(text, BRIEF_LIMIT)
        if (!brief) {
          return { ...stopped, text: "Forkline: the agent wrote no brief. Type /cloud followed by the task." }
        }
        return startBrief(env, brief)
      }
      case "send":
        return flow.send(env, command.task, command.prompt)
      case "pull":
        return flow.pull(env, command)
      case "list":
        return flow.list(env, command.all)
      case "open":
        return flow.open(env, command.task)
      case "show":
        return flow.show(env, command.task)
    }
  }

  /** What to say while at work: at once for a start, and for the rest only when it takes long. */
  const PROGRESS = {
    start: "Forkline: checking this checkout…",
    // The question about the one word says it all.
    word: "",
    brief: "Forkline: writing the task from this conversation…",
    send: "Forkline: sending…",
    pull: "Forkline: fetching…",
    list: "Forkline: reading your tasks…",
    open: "Forkline: looking up the task…",
    show: "Forkline: looking up the task…",
  }

  await ctx.command.transform((editor) =>
    editor.add({
      name: "cloud",
      description: "Run on a Forkline runner [task|list|show|pull|send|help]",
      execute: async ({ sessionID, prompt }) => {
        const command = parse(prompt.text)
        if (command.kind === "help") {
          const typed = prompt.text.trim()
          if (HELP.includes(typed)) return say(sessionID, USAGE)
          const text = line(typed, 500)
          const mistyped =
            `Forkline: "/cloud ${text}" is not a command, so nothing was started. ` +
            `To send it as a task: /cloud -- ${text}`
          return say(sessionID, `${mistyped}\n${USAGE}`)
        }
        const starts = command.kind === "start" || command.kind === "word" || command.kind === "brief"
        const key = `${sessionID}\n${prompt.text.trim()}`
        if (running.has(key)) return say(sessionID, "Forkline: that command is already running.")
        if (starts && starting.has(sessionID)) return say(sessionID, `Forkline: ${BUSY}.`)
        running.add(key)
        if (starts) starting.add(sessionID)
        const done = () => {
          running.delete(key)
          if (starts) starting.delete(sessionID)
        }
        try {
          if (command.kind === "brief") {
            const context = await ctx.session.context({ sessionID })
            if (!context.some((message) => ["user", "assistant", "compaction"].includes(message.type))) {
              done()
              return say(sessionID, "Forkline: there is no conversation to hand over. Type /cloud followed by the task.")
            }
          }
          const files = prompt.files?.length ? "Attached files are not sent." : ""
          if (starts && PROGRESS[command.kind]) {
            await say(sessionID, [PROGRESS[command.kind], files].filter(Boolean).join("\n"))
          } else if (files) await say(sessionID, `Forkline: ${files}`)
        } catch (error) {
          done()
          throw error
        }
        /** @type {Promise<unknown> | undefined} */
        let shown
        const slow = starts
          ? undefined
          : setTimeout(() => (shown = say(sessionID, PROGRESS[command.kind]).catch(() => {})), slowMs)
        const quiet = async () => {
          clearTimeout(slow)
          await shown
        }
        // The client waits for this function, so the rest goes on behind it.
        void (async () => {
          const env = await environment(sessionID, stop.signal)
          const outcome = await handle(env, command)
          await quiet()
          await finish(env, outcome)
        })()
          .catch(async (error) => {
            await quiet()
            if (!(error instanceof Aborted) && !stop.signal.aborted) await say(sessionID, failure(error))
          })
          .catch(() => {})
          .finally(done)
      },
    }),
  )

  await ctx.tool.transform((editor) =>
    editor.add({
      name: "forkline_cloud",
      description:
        "Forkline runs coding tasks on remote runners that work from a fresh clone of the repository. " +
        'action "start" hands work over: write `brief` so that an agent that cannot see this conversation can ' +
        "do it. The person is shown the brief and decides whether it starts and what local work is sent; you " +
        'cannot answer for them. action "status" lists the tasks started from this computer. Use "start" only ' +
        "when the person asked for the work to run on Forkline or in the cloud, and one start at a time.",
      options: { codemode: false },
      input: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["start", "status"] },
          brief: { type: "string", description: 'The task, for "start". No secrets.' },
        },
        required: ["action"],
        additionalProperties: false,
      },
      execute: async (input, context) => {
        const signal = AbortSignal.any([stop.signal, ...(context.signal ? [context.signal] : [])])
        const { sessionID } = context
        try {
          const env = await environment(sessionID, signal)
          if (input.action === "status") {
            const { doc } = await json(["cloud", "list", "--json"], { cwd: env.cwd, signal })
            return { content: forModel(flow.listed(doc).data) }
          }
          if (env.parentID) {
            const why = "Only the session the person works in can hand work to a runner, not a subagent."
            return { content: `${why} Nothing was started.` }
          }
          const brief = clean(input.brief, BRIEF_LIMIT)
          if (!brief) return { content: "Give the task in `brief`." }
          if (starting.has(sessionID)) return { content: `Refused: ${BUSY}. Nothing was started for this call.` }
          starting.add(sessionID)
          try {
            const outcome = await finish(env, await startBrief(env, brief))
            const refused = outcome.state === "stopped" ? "\nDo not ask again unless the person does." : ""
            return { content: forModel(outcome.data) + refused }
          } finally {
            starting.delete(sessionID)
          }
        } catch (error) {
          if (error instanceof Aborted) return { content: "Stopped before anything was started." }
          return { content: forModel({ state: "failed", error: failure(error) }) }
        }
      },
    }),
  )

  return () => stop.abort()
}

export default { id: "forkline", setup }
