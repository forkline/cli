// The "Forkline" section of the sidebar, made of OpenTUI elements without JSX, so that the package
// needs no build. OpenCode provides both imports to plugins; they are not dependencies of this one.
import { createElement, insert, setProp } from "@opentui/solid"
import { createMemo, createSignal } from "solid-js"
import { feed, lines } from "./sidebar.js"

/** @param {string} tag @param {unknown[]} children @param {Record<string, unknown>} [props] */
function element(tag, children, props = {}) {
  const node = createElement(tag)
  for (const [name, value] of Object.entries(props)) setProp(node, name, value)
  for (const child of children) insert(node, child)
  return node
}

/**
 * Add the section. Returns how to take it away.
 * @param {import("./types.js").TuiContext} context
 */
export function mount(context) {
  const [version, setVersion] = createSignal(0)
  const source = feed(context, () => setVersion((now) => now + 1))
  const remove = context.ui.slot({
    append: "sidebar.content",
    render: (/** @type {{ sessionID: string }} */ props) =>
      createMemo(() => {
        // An error here means no section, and nothing else.
        try {
          version()
          const directory = context.data.session.get(props.sessionID)?.location?.directory
          const rows = directory ? lines(source.tasks(directory)) : []
          if (rows.length === 0) return null
          const { text } = context.theme
          const row = (/** @type {unknown} */ content, /** @type {unknown} */ fg) =>
            element("text", [content], { fg, wrapMode: "none" })
          return element("box", [
            row(element("b", ["Forkline"]), text.base),
            ...rows.map((content) => row(content, text.muted)),
          ])
        } catch {
          return null
        }
      }),
  })
  return () => {
    source.stop()
    remove?.()
  }
}
