// What the terminal's sidebar shows: the unfinished tasks of the session's repository, as the server
// half has them. The terminal asks Forkline nothing itself.
import { RPC } from "./rpc.js"
import { clean, line } from "./text.js"

/** OpenCode's sidebar is 42 columns wide, 5 of them padding. */
export const WIDTH = 37
const SHOWN = 5

/**
 * One line for each task, cut to the width, and the number of those that do not fit.
 * @param {{ state: string, title: string }[]} tasks
 */
export function lines(tasks, width = WIDTH) {
  const rows = tasks.slice(0, SHOWN).map((task) => {
    const row = Array.from(`${line(task.state, 10).padEnd(7)}  ${line(clean(task.title), 200) || "task"}`)
    return row.length > width ? `${row.slice(0, width - 1).join("")}…` : row.join("")
  })
  if (tasks.length > SHOWN) rows.push(`+${tasks.length - SHOWN} more: /cloud list`)
  return rows
}

/**
 * The tasks of each directory asked about, read again whenever the server half says that they
 * changed, and when the terminal reconnects.
 * @param {import("./types.js").TuiContext} context
 * @param {() => void} changed
 */
export function feed(context, changed) {
  const rpc = context.client.rpc(RPC)
  /** @type {Map<string, { state: string, title: string }[]>} */
  const known = new Map()

  /** @param {string} directory */
  async function read(directory) {
    try {
      const { tasks } = await rpc.tasks({}, { location: { directory } })
      known.set(directory, tasks)
      changed()
    } catch {
      // What is shown stays: the server half may be restarting.
    }
  }

  const stop = context.data.listen(({ details }) => {
    if (details.type !== `rpc.${RPC.id}.changed` && details.type !== "server.connected") return
    for (const directory of known.keys()) void read(directory)
  })

  return {
    stop,
    /** What is known now; the first question about a directory also reads it. @param {string} directory */
    tasks(directory) {
      const found = known.get(directory)
      if (found) return found
      known.set(directory, [])
      void read(directory)
      return []
    },
  }
}
