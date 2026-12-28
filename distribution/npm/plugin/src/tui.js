// The terminal half. The terminal client does not show a form a plugin created until it reads the
// session's forms again, and it shows the running tasks in its sidebar. /cloud itself is in the
// server half.

/**
 * @param {import("./types.js").TuiContext} context
 * @param {() => Promise<{ mount: typeof import("./sidebar-view.js").mount }>} [view]
 */
export async function setup(context, view = () => import("./sidebar-view.js")) {
  const forms = context.data.on("form.created", (event) => {
    const { sessionID } = event.data.form
    context.data.session.form.invalidate(sessionID)
    void context.data.session.form.sync(sessionID)
  })
  /** @type {(() => void) | undefined} */
  let sidebar
  try {
    sidebar = (await view()).mount(context)
  } catch {
    // An OpenCode without the slot or the plugin RPC: no sidebar, and everything else works.
  }
  return () => {
    forms()
    sidebar?.()
  }
}

export default { id: "forkline", setup: (/** @type {import("./types.js").TuiContext} */ context) => setup(context) }
