import { createContext } from "solid-js"

export type WorkspaceLinkActions = {
  directory: string
  remote?: boolean
  base?: string
  open(path: string, selection?: { start: number; end: number }): void
  external?(path: string): void
  reveal?(path: string): void
  exists?(path: string): Promise<boolean>
  previewable?(path: string): boolean
  externalAllowed?(path: string): boolean
}

export const WorkspaceLink = createContext<WorkspaceLinkActions>()
