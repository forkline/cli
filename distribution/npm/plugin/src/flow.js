// What /cloud and the forkline_cloud tool do. Each flow runs the CLI, turns every question the CLI
// returns into a form, and ends with an outcome: a note for the person and data for the model.
//
// No flag that allows something (--include-local, --pushed-only, --yes) is ever added without the
// person's answer to a form.
import { randomUUID } from "node:crypto"
import { setTimeout as sleep } from "node:timers/promises"
import { Aborted, CliError, json, lastWords, run, TERMINAL } from "./cli.js"
import { ask, FORM_TIMEOUT_MS } from "./forms.js"
import { clean, line, link, names, short, title } from "./text.js"

const ATTEMPTS = 20
const OFFLINE = "Forkline could not be reached. Check your connection."
const MAYBE =
  "The task may have started: /cloud list shows the tasks started from this computer, and the web app shows all of them."
/** A stopped start may still be waiting for the server, and records its task when the answer comes. */
const START_KILL_MS = 30_000
const STARTED = ["started", "queued", "ended"]
const LOCAL = new Set(["local_work", "local_changed", "branch_not_on_remote", "detached_head", "operation_in_progress"])
const RETRY = new Set(["no_credits", "remote_auth_failed", "remote_unreachable", "transport", "rate_limited"])
const PULLED = new Set(["created", "updated", "up_to_date", "ahead"])
const NEXT_STEP = {
  no_git_repository: "Open OpenCode in a folder with a git repository.",
  no_commits: "Make a first commit, then run /cloud again.",
}

/**
 * @typedef {import("./types.js").Context} Context
 * @typedef {import("./types.js").Document} Document
 * @typedef {{ state: string, text: string, data: Record<string, unknown>, task?: string, title?: string }} Outcome
 * @typedef {object} Env
 * @property {Context} ctx
 * @property {string} sessionID
 * @property {string} cwd
 * @property {AbortSignal} signal
 * @property {(text: string) => Promise<void>} say Add a note at once.
 * @property {number} [pollMs] How often a waiting step looks again.
 */

/** @param {string} state @param {(string | false | null | undefined)[]} lines @param {Record<string, unknown>} [data] */
function outcome(state, lines, data = {}) {
  return { state, text: lines.filter(Boolean).join("\n"), data: { state, ...data } }
}

const nothing = (why = "Nothing was started.") => outcome("stopped", [`Forkline: ${why}`])

/**
 * A client may run the lines of a question together, so each one ends as a sentence.
 * @param {string} text
 */
const sentence = (text) =>
  text
    .split("\n")
    .map((part) => part.trimEnd())
    .filter(Boolean)
    .map((part) => (/[.!?…]$/.test(part) ? part : `${part}.`))
    .join("\n")

/**
 * The CLI's advice for this needs a terminal and another sign-in, so the plugin gives its own.
 * @param {Document} doc
 */
function outOfReach(doc) {
  const name = line(doc.repository?.full_name, 100)
  const owner = name.split("/")[0]
  return (
    `Forkline's GitHub connection is on another account than ${owner}, so it can never reach ${name}: an ` +
    `installation of the GitHub App reaches the repositories of its own account only. If ${owner} is connected ` +
    "to a Forkline organization, start the task in that organization in the web app, because /cloud uses your " +
    `default Forkline login. Otherwise ask an owner of ${owner} to install the Forkline GitHub App on it.`
  )
}

/**
 * The git commands a pull suggests. Several are choices: run one after another, a later one would fail.
 * @param {Document} doc
 */
function suggested(doc) {
  const next = (doc.next ?? []).filter((command) => String(command).startsWith("git ")).map((c) => line(c, 300))
  if (next.length > 1) return `Next, one of:\n${next.join("\nor\n")}`
  return next.length === 1 && `Next: ${next[0]}`
}

/** The end of a form that was not answered. @param {import("./forms.js").Reply} reply */
function unanswered(reply, why = "Nothing was started.") {
  return nothing("ended" in reply && reply.ended === "timeout" ? `No answer in 10 minutes. ${why}` : why)
}

/** @param {Document} doc */
function blocked(doc) {
  const reason = String(doc.reason ?? "error")
  // The raw error of a connection that failed names addresses and says nothing more.
  const offline = reason === "transport"
  const url = offline ? undefined : link(doc.action_url)
  const token = offline ? undefined : link(doc.token_url)
  const elsewhere = reason === "no_repository_access" && doc.out_of_reach === true
  const message = offline ? OFFLINE : elsewhere ? outOfReach(doc) : clean(doc.message, 1500)
  return outcome(
    "blocked",
    [
      `Forkline: ${message || reason}`,
      NEXT_STEP[/** @type {keyof typeof NEXT_STEP} */ (reason)],
      url && (reason === "no_credits" ? `Add runner time at ${url}` : `More: ${url}`),
      token && `Token page: ${token}`,
    ],
    { reason: line(reason), message, url },
  )
}

/**
 * A form with one way on and a way out.
 * @param {Env} env @param {string} title @param {string} question @param {string} label
 * @param {string} [description]
 */
async function proceed(env, title, question, label, description) {
  const reply = await ask(
    env.ctx,
    env.sessionID,
    {
      title,
      question,
      options: [
        { value: "go", label, description },
        { value: "stop", label: "Stop" },
      ],
    },
    { signal: env.signal, pollMs: env.pollMs },
  )
  return { go: "answer" in reply && reply.answer === "go", reply }
}

/**
 * Sign in with the CLI's device flow. The link and code are shown while the CLI waits for the browser.
 * @param {Env} env
 * @returns {Promise<true | Outcome>}
 */
async function signIn(env) {
  const first = await proceed(
    env,
    "Sign in to Forkline",
    "You are not signed in to Forkline. Signing in opens your browser.",
    "Sign in",
    "Approve this computer in the browser",
  )
  if (!first.go) return unanswered(first.reply)

  const stop = new AbortController()
  const signal = AbortSignal.any([env.signal, stop.signal])
  /** @type {(found: { url: string, code: string }) => void} */
  let show = () => {}
  const shown = new Promise((resolve) => (show = resolve))
  const login = run(["auth", "login", "--device-timeout", "10m"], {
    cwd: env.cwd,
    signal,
    onStderr: (all) => {
      const found = /Visit (\S+) and enter code: (\S+)/.exec(clean(all))
      const url = found && link(found[1])
      if (url) show({ url, code: line(found[2], 40) })
    },
  })
  login.catch(() => {})
  try {
    const found = await Promise.race([shown, login.then(() => undefined)])
    if (found) {
      const { url, code } = /** @type {{ url: string, code: string }} */ (found)
      for (;;) {
        const reply = await ask(
          env.ctx,
          env.sessionID,
          {
            title: "Sign in to Forkline",
            question: `Open ${url} and enter the code ${code}. This continues by itself.`,
            options: [
              { value: "wait", label: "Keep waiting" },
              { value: "stop", label: "Stop" },
            ],
          },
          { signal: env.signal, until: login, pollMs: env.pollMs },
        )
        if ("ended" in reply && reply.ended === "resolved") break
        if ("answer" in reply && reply.answer === "wait") continue
        return unanswered(reply)
      }
    }
    const { code, stderr } = await login
    if (code === 0) return true
    return outcome("blocked", [
      `Forkline: sign-in did not finish. ${lastWords(stderr)}`,
      `To sign in from a terminal: ${TERMINAL} auth login`,
    ])
  } finally {
    stop.abort()
  }
}

/** `forkline cloud --check`: how things stand, changing nothing. @param {Env} env */
async function check(env, signal = env.signal) {
  const { doc } = await json(["cloud", "--check", "--json"], { cwd: env.cwd, signal })
  return doc
}

/**
 * Wait for the person to connect Forkline to the git server in a browser.
 * @param {Env} env @param {Document} doc
 * @returns {Promise<true | Outcome>}
 */
async function connect(env, doc) {
  const url = link(doc.action_url)
  const token = link(doc.token_url)
  const message = line(doc.message, 400)
  await env.say([`Forkline: ${message}`, url && `Open: ${url}`, token && `Token page: ${token}`].filter(Boolean).join("\n"))
  const question = [
    sentence(message),
    url && `Open ${url} to connect it.`,
    token && `Create the access token at ${token} first.`,
    "This continues by itself.",
  ]
    .filter(Boolean)
    .join("\n")

  const stop = new AbortController()
  const signal = AbortSignal.any([env.signal, stop.signal])
  const connected = (async () => {
    while (!signal.aborted) {
      await sleep(env.pollMs ? env.pollMs * 4 : 5000, undefined, { signal })
      const now = await check(env, signal).catch(() => undefined)
      if (now && now.can_wait !== true && now.reason !== "transport") return
    }
  })()
  connected.catch(() => {})
  const deadline = Date.now() + FORM_TIMEOUT_MS
  try {
    for (;;) {
      const reply = await ask(
        env.ctx,
        env.sessionID,
        {
          title: "Forkline cannot reach the repository yet",
          question,
          options: [
            { value: "check", label: "Check again" },
            { value: "stop", label: "Stop" },
          ],
        },
        { signal: env.signal, deadline, until: connected, pollMs: env.pollMs },
      )
      if ("ended" in reply && reply.ended === "resolved") return true
      if (!("answer" in reply) || reply.answer !== "check") {
        return unanswered(reply, "Nothing was started. Once connected, run the same /cloud command again.")
      }
      const now = await check(env)
      if (now.can_wait !== true) return true
    }
  } finally {
    stop.abort()
  }
}

/**
 * Send local work, start from what is pushed, or neither. The yes covers what `snapshot_id` names:
 * the CLI asks again when that changed.
 * @param {Env} env @param {Document} doc
 * @returns {Promise<{ flag: "--include-local" | "--pushed-only", snapshot?: string } | Outcome>}
 */
async function localWork(env, doc) {
  const local = doc.local
  const can = (/** @type {string} */ flag) => Array.isArray(doc.flags) && doc.flags.includes(flag)
  // A yes to send is bound to what was listed.
  const send = can("--include-local") && !!local?.snapshot_id
  const pushed = can("--pushed-only")
  if (!local || (!send && !pushed)) return blocked(doc)
  const remote = line(doc.repository?.remote ?? "origin", 60)
  const repository = line(doc.repository?.full_name ?? "the repository", 100)
  const commits = ["unpushed", "branch_not_on_remote", "detached"].includes(String(local.state))
  const list = (/** @type {string} */ label, /** @type {string[] | undefined} */ files) =>
    !!files?.length && `${label}: ${names(files)}.`
  const question = [
    doc.reason === "local_work" ? `This checkout has work that is not on ${remote}.` : sentence(line(doc.message, 300)),
    send && list("Changed, would be sent", local.changed),
    send && commits && `Your commits that are not on ${remote} would be sent.`,
    list("Stays here, untracked (git add to include)", local.untracked),
    list("Stays here, looks like a secret", local.secret),
    list("Stays here, submodule changes", local.submodules),
    send && `Everyone with access to ${repository} can see the pushed branch, and pushing can start CI.`,
  ]
  const stop = { value: "stop", label: "Do not start", description: "Nothing is sent or started" }
  const include = send && {
    value: "include",
    label: "Send my local work",
    description: `As a new branch on ${remote}; your checkout stays as it is`,
  }
  const leave = pushed && {
    value: "pushed",
    label: "Start from what is pushed",
    description: `From ${remote}/${line(local.remote_branch, 100)}; local work stays here`,
  }
  const options = [stop, include, leave].filter((option) => !!option)
  const form = { title: "Forkline: local work", question: question.filter(Boolean).join("\n"), options }
  let reply = await ask(env.ctx, env.sessionID, form, { signal: env.signal, pollMs: env.pollMs })

  if ("answer" in reply && reply.answer === "include" && include && local.secrets_in_commits?.length) {
    reply = await ask(
      env.ctx,
      env.sessionID,
      {
        title: "Forkline: files that look like secrets",
        question:
          `Your unpushed commits add or change: ${names(local.secrets_in_commits, Infinity)}.\n` +
          `Sending them publishes these files to everyone with access to ${repository}.`,
        // Publishing them comes last.
        options: [stop, leave, { ...include, label: "Send them anyway" }].filter((option) => !!option),
      },
      { signal: env.signal, pollMs: env.pollMs },
    )
  }
  if ("answer" in reply && reply.answer === "include" && send) {
    return { flag: "--include-local", snapshot: local.snapshot_id ?? undefined }
  }
  if ("answer" in reply && reply.answer === "pushed" && pushed) return { flag: "--pushed-only" }
  return unanswered(reply)
}

/**
 * Answer what the CLI could not do without the person. `true` runs it again.
 * @param {Env} env @param {Document} doc
 * @returns {Promise<true | Outcome>}
 */
async function retry(env, doc) {
  const reason = String(doc.reason)
  const url = link(doc.action_url)
  const message = clean(doc.message, 600)
  if (reason === "no_remote") {
    const asked = await proceed(
      env,
      "Forkline: this repository has no remote",
      `${sentence(message)}\nA runner clones from your git server. To create a private repository there and push to it, ` +
        `run this in a terminal in this folder: ${TERMINAL} cloud "your task" (it asks first).`,
      "I added a remote, try again",
    )
    return asked.go ? true : unanswered(asked.reply)
  }
  const see = url && (reason === "no_credits" ? `Add runner time at ${url}, then try again.` : `Open ${url} to see more.`)
  const asked = await proceed(
    env,
    "Forkline could not start the task",
    reason === "transport" ? OFFLINE : [sentence(message), see].filter(Boolean).join("\n"),
    "Try again",
  )
  return asked.go ? true : unanswered(asked.reply)
}

/** A start that may or may not have happened. @param {string} [also] */
function unsure(also) {
  return outcome("unsure", [`Forkline: ${MAYBE}`, also], { message: MAYBE })
}

/**
 * Start a task with `prompt`.
 * @param {Env} env @param {string} prompt
 * @returns {Promise<Outcome>}
 */
export async function start(env, prompt) {
  // Once a start may have reached the server, no ending may say that nothing happened.
  const sent = { maybe: false }
  let result
  try {
    result = await attempts(env, prompt, sent)
  } catch (error) {
    if (!sent.maybe || !(error instanceof Aborted || error instanceof CliError)) throw error
    return unsure(error instanceof CliError ? clean(error.message, 800) : undefined)
  }
  if (!sent.maybe || result.task || result.state === "unsure") return result
  return unsure(result.state === "blocked" ? result.text.replace(/^Forkline: /, "") : undefined)
}

/**
 * What a start that was stopped while the CLI ran comes to.
 * @param {Document | undefined} doc @param {string} name @param {{ maybe: boolean }} sent
 */
function stoppedDuring(doc, name, sent) {
  // The CLI finishes a start that is on its way to the server, and says how it went.
  if (doc && STARTED.includes(String(doc.status))) return started(doc, name, true)
  if (doc?.reason === "interrupted") return nothing(`Stopped. ${line(doc.message, 600)}`)
  if (doc && doc.status !== "unknown") return nothing("Stopped. Nothing was started.")
  sent.maybe = true
  return unsure()
}

/**
 * Run the start, and again after each answer of the person.
 * @param {Env} env @param {string} prompt @param {{ maybe: boolean }} sent
 * @returns {Promise<Outcome>}
 */
async function attempts(env, prompt, sent) {
  const key = `oc-${randomUUID()}`
  /** @type {Set<string>} */
  const flags = new Set()
  /** @type {string | undefined} */
  let snapshot
  let signedIn = false
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const expect = flags.has("--include-local") && snapshot ? [`--expect-snapshot=${snapshot}`] : []
    const args = ["cloud", "--json", "--client-session-id", env.sessionID, "--idempotency-key", key, ...flags, ...expect, "-"]
    let doc
    try {
      ;({ doc } = await json(args, { cwd: env.cwd, input: prompt, signal: env.signal, killAfterMs: START_KILL_MS }))
    } catch (error) {
      if (error instanceof Aborted && error.ran) return stoppedDuring(error.doc, title(prompt), sent)
      if (error instanceof CliError && error.ran) sent.maybe = true
      throw error
    }
    if (STARTED.includes(String(doc.status))) return started(doc, title(prompt))

    const reason = String(doc.reason)
    /** @type {true | Outcome} */
    let next
    if (reason === "not_signed_in") {
      if (signedIn) return blocked(doc)
      next = await signIn(env)
      signedIn = true
    } else if (doc.can_wait === true) {
      // The CLI says what it would wait for itself; anything else is reported at once.
      next = await connect(env, doc)
    } else if (reason === "not_active") {
      const name = line(doc.repository?.full_name, 100)
      const reply = await ask(
        env.ctx,
        env.sessionID,
        {
          title: "Forkline: activate the repository",
          question:
            `${name} is not active on Forkline yet. Activating it turns on the routines of your Forkline ` +
            "account or organization for it: they can fix failing checks, resolve merge conflicts and answer " +
            "@forkline mentions there, for everyone who works on it, using your runner time.",
          options: [
            { value: "stop", label: "Do not start" },
            { value: "activate", label: "Activate and start" },
          ],
        },
        { signal: env.signal, pollMs: env.pollMs },
      )
      if (!("answer" in reply) || reply.answer !== "activate") return unanswered(reply)
      flags.add("--yes")
      next = true
    } else if (reason === "repository_removed") {
      const name = line(doc.repository?.full_name, 100)
      const reply = await ask(
        env.ctx,
        env.sessionID,
        {
          title: "Forkline: restore the repository",
          question:
            `${name} was removed from Forkline. Restoring it brings back its settings and turns routines ` +
            "on for it again: they can fix failing checks, resolve merge conflicts and answer @forkline " +
            "mentions there, for everyone who works on it, using your runner time.",
          options: [
            { value: "stop", label: "Do not start" },
            { value: "restore", label: "Restore and start" },
          ],
        },
        { signal: env.signal, pollMs: env.pollMs },
      )
      if (!("answer" in reply) || reply.answer !== "restore") return unanswered(reply)
      flags.add("--yes")
      next = true
    } else if (LOCAL.has(reason)) {
      const choice = await localWork(env, doc)
      if (!("flag" in choice)) return choice
      flags.delete("--include-local")
      flags.delete("--pushed-only")
      flags.add(choice.flag)
      snapshot = choice.snapshot
      next = true
    } else if (reason === "start_outcome_unknown") {
      sent.maybe = true
      const asked = await proceed(
        env,
        "Forkline: did the task start?",
        `${sentence(line(doc.message.split(" Repeat ")[0], 300))}\nAsking again cannot start a second task.`,
        "Ask again",
      )
      if (!asked.go) return unsure()
      // What the CLI's own repeat command says: the same start, decided as before.
      if (!flags.has("--include-local")) flags.add(doc.sent ? "--include-local" : "--pushed-only")
      next = true
    } else if (reason === "no_remote" || RETRY.has(reason)) {
      next = await retry(env, doc)
    } else {
      return blocked(doc)
    }
    if (next !== true) return next
  }
  return nothing(`Still not possible after several tries. To see why, run: ${TERMINAL} cloud --check`)
}

/** @param {Document} doc @param {string} name @param {boolean} [stopped] @returns {Outcome} */
function started(doc, name, stopped) {
  const task = doc.task
  const url = link(task?.url)
  const sent = doc.sent?.branch && line(doc.sent.branch, 100)
  const from = !sent && doc.git_ref && line(doc.git_ref, 100)
  const untracked = doc.local?.untracked
  const secret = doc.local?.secret
  const head = {
    started: `running "${name}".`,
    queued: `queued "${name}". ${line(doc.message, 300).replace(/^Task queued\.\s*/, "")}`,
    ended: `"${name}" has already ended.`,
  }[/** @type {"started"} */ (String(doc.status))]
  return {
    ...outcome(
      String(doc.status),
      [
        `Forkline: ${head}`,
        stopped && "You stopped after it had been sent, so it goes on.",
        url,
        sent && `Your local work was sent as the branch ${sent}.`,
        from && `It works from the branch ${from}.`,
        !!untracked?.length && `Not sent (untracked): ${names(untracked)}. To include new files, git add them first.`,
        !!secret?.length && `Not sent (looks like a secret): ${names(secret)}.`,
        doc.status !== "ended" && "A note appears here when it ends.",
      ],
      { task_id: task?.id, url, branch: sent || from || undefined },
    ),
    task: typeof task?.id === "string" ? task.id : undefined,
    title: name,
  }
}

/** Run a command that only needs a signed-in person. @param {Env} env @param {string[]} args @param {string} [input] */
async function signedInRun(env, args, input) {
  const once = () => json(args, { cwd: env.cwd, input, signal: env.signal })
  let { doc } = await once()
  if (doc.reason === "not_signed_in") {
    const signed = await signIn(env)
    if (signed !== true) return signed
    ;({ doc } = await once())
  }
  return doc
}

/** A task the CLI chose itself. @param {string | null | undefined} prompt @param {unknown} id */
function newest(prompt, id) {
  return `"${title(prompt) || "task"}" (${short(id)}), the newest task started from this checkout`
}

/** @param {Env} env @param {string | undefined} task @param {string} prompt @returns {Promise<Outcome>} */
export async function send(env, task, prompt) {
  const args = ["cloud", "send", "--json", "--client-session-id", env.sessionID, "--idempotency-key", `oc-${randomUUID()}`]
  args.push("--", ...(task ? [task] : []), "-")
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const doc = await signedInRun(env, args, prompt)
    if ("state" in doc) return doc
    if (STARTED.includes(String(doc.status))) {
      const url = link(doc.task?.url)
      return {
        ...outcome(
          String(doc.status),
          [
            `Forkline: ${line(doc.message, 300)}`,
            doc.chosen === "newest" && `To ${newest(doc.source_prompt, doc.source_task_id)}.`,
            url,
            "A note appears here when it ends.",
          ],
          { task_id: doc.task?.id, url },
        ),
        task: typeof doc.task?.id === "string" ? doc.task.id : undefined,
        title: title(prompt),
      }
    }
    if (!["start_outcome_unknown", "transport", "rate_limited"].includes(String(doc.reason))) return blocked(doc)
    const asked = await proceed(
      env,
      "Forkline: the message may not have arrived",
      `${doc.reason === "transport" ? OFFLINE : line(doc.message.split(" Repeat ")[0], 300)}\nSending again cannot deliver it twice.`,
      "Send again",
    )
    if (!asked.go) return unanswered(asked.reply, "The message may have arrived: /cloud list shows the tasks.")
  }
  return nothing("The message could not be sent.")
}

/**
 * Fetch the branch a task pushed. A local branch only fast-forwards, and is checked out only with --switch.
 * @param {Env} env @param {{ task?: string, switch?: boolean, branch?: string }} options
 * @returns {Promise<Outcome>}
 */
export async function pull(env, options) {
  let { task, branch } = options
  /** Which task, when the person named none. */
  let picked = ""
  for (;;) {
    const args = ["cloud", "pull", "--json"]
    if (options.switch) args.push("--switch")
    if (branch) args.push(`--branch=${branch}`)
    if (task) args.push(task)
    const doc = await signedInRun(env, args)
    if ("state" in doc) return doc
    if (doc.chosen === "newest") picked = newest(doc.prompt, doc.task_id)
    const from = picked && `Task: ${picked}.`
    if (doc.reason === "several_branches" && !branch) {
      const branches = (doc.branches ?? []).filter((name) => name === line(name)).slice(0, 20)
      const reply = await ask(
        env.ctx,
        env.sessionID,
        {
          title: "Forkline: which branch?",
          question: [from, "The task pushed several branches."].filter(Boolean).join("\n"),
          options: [...branches.map((name) => ({ value: name, label: name })), { value: " stop", label: "None" }],
        },
        { signal: env.signal, pollMs: env.pollMs },
      )
      if (!("answer" in reply) || !branches.includes(reply.answer)) return unanswered(reply, "Nothing was fetched.")
      branch = reply.answer
      task = doc.task_id ?? task
      continue
    }
    if (!PULLED.has(String(doc.reason))) {
      const result = doc.result_text && `The agent's answer so far: ${clean(doc.result_text, 1500)}`
      const failed = blocked(doc)
      return outcome("blocked", [failed.text, suggested(doc), from, result], failed.data)
    }
    const url = link(doc.pull_request_url)
    return outcome(
      "pulled",
      [
        `Forkline: ${line(doc.message, 400)}`,
        from,
        suggested(doc),
        url && `Pull request: ${url}`,
      ],
      { task_id: doc.task_id, branch: line(doc.branch), commit: line(doc.commit), pull_request_url: url },
    )
  }
}

/** The tasks started from this computer. @param {Env} env @param {boolean} all @returns {Promise<Outcome>} */
export async function list(env, all) {
  const doc = await signedInRun(env, ["cloud", "list", "--json", ...(all ? ["--all"] : [])])
  if ("state" in doc) return doc
  return listed(doc)
}

/** @param {Document} doc @returns {Outcome} */
export function listed(doc) {
  if (doc.status !== "ok") return blocked(doc)
  const tasks = (doc.tasks ?? []).slice(0, 10).map((task) => ({
    task_id: line(task.task_id, 40),
    status: line(task.status, 30),
    repository: line(task.repository, 100),
    prompt: title(task.prompt),
  }))
  if (tasks.length === 0) return outcome("listed", [`Forkline: ${clean(doc.message, 300)}`], { tasks })
  return outcome(
    "listed",
    [
      "Forkline tasks:",
      ...tasks.map((task) => `${short(task.task_id)}  ${task.status.padEnd(9)}  ${task.prompt}`),
      clean(doc.message, 300),
    ],
    { tasks },
  )
}

/** @param {Env} env @param {string | undefined} task @returns {Promise<Outcome>} */
export async function open(env, task) {
  const doc = await signedInRun(env, ["cloud", "open", "--json", ...(task ? [task] : [])])
  if ("state" in doc) return doc
  const url = link(doc.task?.url)
  if (!url) return blocked(doc)
  return outcome("opened", [`Forkline task page (${short(doc.task?.id)}): ${url}`], { task_id: doc.task?.id, url })
}

/** How a task stands. @param {Env} env @param {string | undefined} task @returns {Promise<Outcome>} */
export async function show(env, task) {
  const doc = await signedInRun(env, ["cloud", "show", "--json", ...(task ? [task] : [])])
  if ("state" in doc) return doc
  if (doc.status !== "ok") return blocked(doc)
  const found = report(doc)
  if (doc.chosen !== "newest") return found
  return { ...found, text: `${found.text}\n(${short(doc.task_id)}, the newest task started from this checkout)` }
}

export const FINAL = new Set(["completed", "failed", "cancelled"])

/**
 * The note about a task, from its `show` document.
 * @param {Document} doc @param {string} [known] The title, where the plugin has it.
 * @returns {Outcome}
 */
export function report(doc, known) {
  const status = line(doc.task_status, 30)
  const url = link(doc.url)
  const pullRequest = link(doc.pull_request_url)
  const branches = (doc.branches ?? []).map((name) => line(name, 100))
  const name = known || title(doc.prompt)
  const named = name ? `"${name}"` : "the task"
  const head =
    {
      completed: `finished ${named}.`,
      failed: `${named} failed.`,
      cancelled: `${named} was cancelled.`,
      // The only thing that puts a task on hold.
      suspended: `${named} is on hold: you are out of runner time.`,
      pending: `${named} is queued.`,
    }[/** @type {"completed"} */ (status)] ?? `${named} is ${status}.`
  const billing = status === "suspended" && url ? new URL("/billing", url).href : undefined
  const result = clean(doc.result_text, 1500)
  const failure = clean(doc.failure, 600)
  return outcome(
    status,
    [
      `Forkline: ${head}`,
      status === "suspended" &&
        `Add runner time${billing ? ` at ${billing}` : ""} and it resumes by itself. After 7 days on hold it is cancelled.`,
      failure && `Reason: ${failure}`,
      result && `\n${result}\n`,
      branches.length > 0 && `Branch: ${branches.join(", ")}`,
      pullRequest && `Pull request: ${pullRequest}`,
      url,
      branches.length > 0 && `To fetch the branch here: /cloud pull ${short(doc.task_id)}`,
    ],
    {
      task_id: doc.task_id,
      title: name || undefined,
      status,
      branches,
      pull_request_url: pullRequest,
      url,
      result: clean(doc.result_text, 4000),
      failure: failure || undefined,
    },
  )
}
