import type { createFileTreeStore } from "./tree-store"

export const MAX_TREE_DEPTH = 128

export async function revealFile(
  tree: ReturnType<typeof createFileTreeStore>,
  input: string,
  normalizeDir: (dir: string) => string,
  current: () => boolean,
) {
  const file = input.replaceAll("\\", "/").replace(/^\.\//, "")
  const parts = file.split("/")
  if (parts.length > MAX_TREE_DEPTH + 1 || file.includes("\0") || file.includes(":")) return
  if (parts.some((part) => !part || part === "." || part === "..")) return

  // Tree keys are raw SDK paths. Never let URL normalization redirect a directory lookup.
  const parents = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"))
  if (parents.some((dir) => normalizeDir(dir) !== dir || Object.hasOwn(Object.prototype, dir))) return

  let dir = ""
  for (const child of [...parents, file]) {
    if (!current()) return
    const cached = tree.isLoaded(dir)
    const type = child === file ? "file" : "directory"
    const contains = () => tree.children(dir).some((node) => node.path === child && node.type === type)
    if (!cached || !contains() || tree.dirState(dir)?.loading) {
      await tree.listDir(dir, { force: cached })
      if (!current() || tree.dirState(dir)?.error || !contains()) return
    }
    dir = child
  }

  for (const parent of parents) tree.expandDir(parent)
  return file
}
