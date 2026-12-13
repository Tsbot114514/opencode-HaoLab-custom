import type { SelectedLineRange } from "@/context/file"
import type { ServerConnection } from "@/context/server"

type Preview = { path: string; selection?: SelectedLineRange; reveal?: boolean }
const previews = new WeakMap<ServerConnection.Any, { directory: string; target: Preview; at: number }>()

export function handoffPreview(server: ServerConnection.Any, directory: string, target: Preview) {
  previews.set(server, { directory, target, at: Date.now() })
}

export function takePreview(server: ServerConnection.Any, directory: string) {
  const pending = previews.get(server)
  previews.delete(server)
  if (pending?.directory === directory && Date.now() - pending.at < 60_000) return pending.target
}

type HandoffSession = {
  prompt: string
  files: Record<string, SelectedLineRange | null>
}

const MAX = 40

const store = {
  session: new Map<string, HandoffSession>(),
  terminal: new Map<string, string[]>(),
}

const touch = <K, V>(map: Map<K, V>, key: K, value: V) => {
  map.delete(key)
  map.set(key, value)
  while (map.size > MAX) {
    const first = map.keys().next().value
    if (first === undefined) return
    map.delete(first)
  }
}

export const setSessionHandoff = (key: string, patch: Partial<HandoffSession>) => {
  const prev = store.session.get(key) ?? { prompt: "", files: {} }
  touch(store.session, key, { ...prev, ...patch })
}

export const getSessionHandoff = (key: string) => store.session.get(key)

export const setTerminalHandoff = (key: string, value: string[]) => {
  touch(store.terminal, key, value)
}

export const getTerminalHandoff = (key: string) => store.terminal.get(key)
