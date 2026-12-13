import { expect, test } from "bun:test"
import type { FileNode } from "@opencode-ai/sdk/v2"
import { createPathHelpers } from "./path"
import { revealFile } from "./reveal"
import { createFileTreeStore } from "./tree-store"

function fixture() {
  const scope = () => "/repo"
  const { normalizeDir } = createPathHelpers(scope)
  const calls: string[] = []
  const entries = new Map([
    ["", "src"],
    ["src", "src/lib"],
    ["src/lib", "src/lib/a b.ts"],
  ])
  const tree = createFileTreeStore({
    scope,
    normalizeDir,
    async list(dir): Promise<FileNode[]> {
      calls.push(dir)
      const path = entries.get(dir)
      if (!path) return []
      const type = entries.has(path) ? "directory" : "file"
      return [{ path, type, absolute: `/repo/${path}`, name: path.split("/").pop()!, ignored: false }]
    },
    onError(message) {
      throw new Error(message)
    },
  })
  const reveal = (path: string, current = () => true) => revealFile(tree, path, normalizeDir, current)
  return { calls, entries, tree, reveal }
}

test("expands only verified parents and reuses cached listings on repeat reveal", async () => {
  const f = fixture()
  expect(await f.reveal(".\\src\\lib\\a b.ts")).toBe("src/lib/a b.ts")
  expect(f.tree.dirState("src")?.expanded).toBe(true)
  f.tree.collapseDir("src/lib")
  expect(await f.reveal("src/lib/a b.ts")).toBe("src/lib/a b.ts")
  expect(f.tree.dirState("src/lib")?.expanded).toBe(true)
  expect(f.calls).toEqual(["", "src", "src/lib"])
})

test("refreshes a cached miss and never descends through a file", async () => {
  const f = fixture()
  await f.tree.listDir("")
  f.entries.set("", "new.txt")
  expect(await f.reveal("new.txt")).toBe("new.txt")
  expect(await f.reveal("new.txt/child")).toBeUndefined()
  expect(f.calls.every((dir) => dir === "")).toBe(true)
})

test("rejects unsafe or redirected paths before listing", async () => {
  const f = fixture()
  for (const path of ["/abs", "C:\\file", "\\\\host\\file", "file:///a", "src/../a", "%2e%2e/a", "a#b/c"]) {
    expect(await f.reveal(path)).toBeUndefined()
  }
  expect(f.calls).toEqual([])
})

test("stops after an in-flight list if the workspace or request changes", async () => {
  const f = fixture()
  let current = true
  const pending = f.reveal("src/lib/a b.ts", () => current)
  current = false
  expect(await pending).toBeUndefined()
  expect(f.calls).toEqual([""])
  expect(f.tree.dirState("src")?.expanded).not.toBe(true)
})
