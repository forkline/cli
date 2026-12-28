// Provided by OpenCode to the terminal half at run time, so not dependencies: what is used of them.
declare module "@opentui/solid" {
  export function createElement(tag: string): unknown
  export function insert(parent: unknown, child: unknown): void
  export function setProp(node: unknown, name: string, value: unknown): void
}
declare module "solid-js" {
  export function createMemo<T>(value: () => T): () => T
  export function createSignal<T>(value: T): [() => T, (next: (now: T) => T) => void]
}
