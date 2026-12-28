// Runs the `forkline` binary of this package's own `@forkline/cli`. The CLI does everything: signing
// in, connecting, pushing the branch and starting. Its `--json` documents are the contract.
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import { homedir } from "node:os"
import { clean, line } from "./text.js"

const CONTRACT = 1
const OUTPUT_LIMIT = 4 * 1024 * 1024
const KILL_AFTER_MS = 5000

export class CliError extends Error {
  /** The CLI ran, so it may have done part of what it was asked. */
  ran = false
}

export class Aborted extends Error {
  /**
   * @param {string} [stdout] What a CLI that was stopped still printed; absent when none was run.
   */
  constructor(stdout) {
    super("Stopped.")
    this.ran = stdout !== undefined
    this.stdout = stdout ?? ""
    /** @type {import("./types.js").Document | undefined} */
    this.doc = undefined
  }
}

/** End the CLI and what it started. @param {import("node:child_process").ChildProcess} child */
function terminate(child) {
  if (process.platform !== "win32") return child.kill("SIGINT")
  // Windows ends one process only unless told to take the tree. The full path, so that a
  // `taskkill.exe` in the checkout is not run.
  const taskkill = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\taskkill.exe`
  spawn(taskkill, ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true }).on("error", () =>
    child.kill(),
  )
  return true
}

/**
 * The platform package's binary itself: the JavaScript launcher of `@forkline/cli` needs Node, and
 * inside OpenCode `process.execPath` is OpenCode.
 */
export function findBinary(env = process.env) {
  if (env.FORKLINE_BINARY) return env.FORKLINE_BINARY
  const platform = `${process.platform}-${process.arch}`
  let targets = [platform]
  if (process.platform === "linux") {
    const report = /** @type {{ header?: { glibcVersionRuntime?: string } } | undefined} */ (
      process.report?.getReport()
    )
    const musl = report?.header !== undefined && !report.header.glibcVersionRuntime
    targets = musl ? [`${platform}-musl`, `${platform}-gnu`] : [`${platform}-gnu`, `${platform}-musl`]
  }
  const file = process.platform === "win32" ? "forkline.exe" : "forkline"
  try {
    const own = createRequire(import.meta.url)
    const cli = createRequire(own.resolve("@forkline/cli/package.json"))
    for (const target of targets) {
      try {
        return cli.resolve(`@forkline/cli-${target}/bin/${file}`)
      } catch {
        // the other libc
      }
    }
  } catch {
    // no @forkline/cli at all
  }
  throw new CliError(
    `The Forkline CLI for this system (${platform}) was not installed with the plugin. ` +
      "Forkline supports macOS, Linux and Windows on x64 and arm64. To install it again, run " +
      "`opencode service stop`, delete ~/.cache/opencode/npm/@forkline and start OpenCode, " +
      "or set FORKLINE_BINARY to an installed forkline.",
  )
}

/**
 * @typedef {object} RunOptions
 * @property {string} cwd
 * @property {boolean} [anywhere] For a command that names its task: run elsewhere when `cwd` is gone.
 * @property {string} [input]
 * @property {AbortSignal} [signal]
 * @property {(all: string) => void} [onStderr]
 * @property {number} [killAfterMs] How long a stopped CLI may take to end by itself.
 */

/**
 * @param {string[]} args
 * @param {RunOptions} options
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
export function run(args, { cwd, anywhere, input, signal, onStderr, killAfterMs = KILL_AFTER_MS }) {
  const binary = findBinary()
  if (!anywhere && !existsSync(cwd)) {
    return Promise.reject(
      new CliError(`The folder of this session is not there any more: ${line(cwd, 300)}. Nothing was done.`),
    )
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Aborted())
    const child = spawn(binary, args, {
      cwd: existsSync(cwd) ? cwd : homedir(),
      env: { ...process.env, NO_COLOR: "1" },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    })
    let stdout = ""
    let stderr = ""
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let kill
    const stop = () => {
      terminate(child)
      kill = setTimeout(() => child.kill("SIGKILL"), killAfterMs)
      kill.unref()
    }
    signal?.addEventListener("abort", stop, { once: true })
    const done = () => {
      signal?.removeEventListener("abort", stop)
      clearTimeout(kill)
    }
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      if (stdout.length < OUTPUT_LIMIT) stdout += chunk
    })
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-16384)
      onStderr?.(stderr)
    })
    child.stdin.on("error", () => {}) // it may end without reading
    child.stdin.end(input ?? "")
    child.on("error", (error) => {
      done()
      const code = /** @type {NodeJS.ErrnoException} */ (error).code
      reject(new CliError(`The Forkline CLI could not be run (${line(code ?? error.message)}): ${line(binary, 300)}`))
    })
    child.on("close", (code) => {
      done()
      if (signal?.aborted) return reject(new Aborted(stdout))
      resolve({ code: code ?? 1, stdout, stderr })
    })
  })
}

/** How a terminal runs the CLI without installing it. */
export const TERMINAL = "npx -y @forkline/cli"

/** The CLI names its commands as `forkline …`, which a user of the plugin may not have. @param {string} text */
function runnable(text) {
  return text.replaceAll("`forkline ", `\`${TERMINAL} `)
}

/** The last thing the CLI said on stderr, for an error that has no document. @param {string} stderr */
export function lastWords(stderr) {
  return runnable(line(clean(stderr).split("\n").filter(Boolean).at(-1) ?? "", 300))
}

/**
 * One `--json` run: its document and exit code.
 * @param {string[]} args
 * @param {RunOptions} options
 * @returns {Promise<{ code: number, doc: import("./types.js").Document }>}
 */
export async function json(args, options) {
  let result
  try {
    result = await run(args, options)
  } catch (error) {
    if (error instanceof Aborted) error.doc = parse(error.stdout)
    throw error
  }
  const { code, stdout, stderr } = result
  const doc = parse(stdout)
  if (!doc) {
    const error = unread(`Forkline did not answer as expected (exit code ${code}). ${lastWords(stderr)}`.trim())
    error.ran = code !== 2 // a usage error, before anything was done
    throw error
  }
  if (doc.version !== CONTRACT) {
    throw unread(
      "The Forkline CLI answered in a format this plugin does not read. Update the plugin: " +
        "opencode plugin update @forkline/opencode-plugin",
    )
  }
  if (typeof doc.message === "string") doc.message = runnable(doc.message)
  return { code, doc }
}

/** @param {string} stdout @returns {import("./types.js").Document | undefined} */
function parse(stdout) {
  try {
    const doc = JSON.parse(stdout)
    return typeof doc?.version === "number" ? doc : undefined
  } catch {
    return undefined
  }
}

/** @param {string} message */
function unread(message) {
  return Object.assign(new CliError(message), { ran: true })
}
