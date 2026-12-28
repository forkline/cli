// The parts of OpenCode 2's plugin API this package uses. A plugin definition is a plain object, so
// `@opencode/plugin` is not needed at run time.

/** A `forkline cloud --json` document: the fields the plugin reads. */
export interface Document {
  version: number
  status: string
  reason: string | null
  message: string
  action_url?: string | null
  token_url?: string | null
  can_wait?: boolean
  out_of_reach?: boolean
  flags?: string[]
  next?: string[]
  repository?: { remote?: string; full_name?: string } | null
  local?: {
    branch?: string | null
    head?: string | null
    state?: string
    remote_branch?: string | null
    changed?: string[]
    untracked?: string[]
    secret?: string[]
    submodules?: string[]
    secrets_in_commits?: string[]
    snapshot_id?: string | null
  } | null
  sent?: { branch: string } | null
  git_ref?: string | null
  task?: { id?: string; runner_id?: string | null; url?: string | null; wait_reason?: string | null } | null
  // Subcommands
  chosen?: string | null
  prompt?: string | null
  source_task_id?: string | null
  source_prompt?: string | null
  tasks?: { task_id: string; status: string; repository: string; prompt: string; url: string | null }[]
  task_id?: string | null
  task_status?: string | null
  completed_at?: string | null
  result_text?: string | null
  failure?: string | null
  pull_request_url?: string | null
  url?: string | null
  branch?: string | null
  branches?: string[]
  commit?: string | null
}

export interface Command {
  name: string
  description: string
  execute(invocation: { sessionID: string; prompt: { text: string; files?: unknown[] } }): Promise<unknown>
}

export interface Tool {
  name: string
  description: string
  options?: { codemode?: boolean }
  input: object
  execute(
    input: { action?: string; brief?: string },
    context: { sessionID: string; signal?: AbortSignal },
  ): Promise<{ content: string }>
}

type FormState =
  | { status: "pending" }
  | { status: "answered"; answer: Record<string, unknown> }
  | { status: "cancelled"; message?: string }

export interface Context {
  app: { version: string }
  options?: Record<string, unknown>
  location: { directory: string; project?: { id: string } }
  rpc?: {
    register(
      definition: typeof import("./rpc.js").RPC,
      handlers: { tasks(): Promise<{ tasks: { state: string; title: string }[] }> },
    ): Promise<{ events: { emit(name: "changed", data: {}): unknown } }>
  }
  command: { transform(change: (editor: { add(command: Command): void }) => void): Promise<unknown> }
  tool: { transform(change: (editor: { add(tool: Tool): void }) => void): Promise<unknown> }
  session: {
    get(input: {
      sessionID: string
    }): Promise<{ parentID?: string; projectID?: string; location?: { directory?: string } }>
    context(input: { sessionID: string }): Promise<readonly { type: string }[]>
    generate(input: { sessionID: string; prompt: string }): Promise<{ text: string }>
    synthetic(input: {
      sessionID: string
      id?: string
      text: string
      description?: string
      resume?: boolean
    }): Promise<unknown>
    form: {
      create(input: { sessionID: string; title: string; fields: object[] }): Promise<{ id: string }>
      get(input: { sessionID: string; formID: string }): Promise<{ state: FormState }>
      cancel(input: { sessionID: string; formID: string }): Promise<unknown>
    }
  }
  storage: {
    get(key: string): Promise<unknown>
    set(key: string, value: any): Promise<void>
    remove(key: string): Promise<void>
    scan(options: { prefix: string; after?: string; limit?: number }): Promise<{
      entries: readonly { key: string; value: unknown }[]
      next?: string
    }>
  }
}

export interface TuiContext {
  data: {
    on(type: "form.created", listener: (event: { data: { form: { sessionID: string } } }) => void): () => void
    listen(handler: (event: { details: { type: string } }) => void): () => void
    session: {
      get(sessionID: string): { location?: { directory?: string } } | undefined
      form: { invalidate(sessionID: string): void; sync(sessionID: string): Promise<unknown> }
    }
  }
  client: {
    rpc(definition: typeof import("./rpc.js").RPC): {
      tasks(
        input: {},
        options: { location: { directory: string } },
      ): Promise<{ tasks: { state: string; title: string }[] }>
    }
  }
  theme: { text: { base: unknown; muted: unknown } }
  ui: {
    slot(claim: { append: "sidebar.content"; render: (props: { sessionID: string }) => unknown }): (() => void) | void
  }
}
