// What the two halves of the plugin say to each other over OpenCode's plugin RPC: the terminal may
// be on another machine than the server, where the tasks are followed.

const NOTHING = /** @type {const} */ ({ type: "object", additionalProperties: false })
const TASK = {
  type: "object",
  properties: { state: { type: "string" }, title: { type: "string" } },
  required: ["state", "title"],
  additionalProperties: false,
}

export const RPC = {
  id: "forkline",
  methods: {
    /** The unfinished tasks of the repository of the location asked. */
    tasks: {
      input: NOTHING,
      output: {
        type: "object",
        properties: { tasks: { type: "array", items: TASK } },
        required: ["tasks"],
        additionalProperties: false,
      },
    },
  },
  events: { changed: { schema: NOTHING } },
}
