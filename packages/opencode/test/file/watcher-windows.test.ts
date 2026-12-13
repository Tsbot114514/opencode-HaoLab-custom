import { describe, expect, test } from "bun:test"
import type ParcelWatcher from "@parcel/watcher"
// @ts-ignore Parcel's public wrapper has no declaration file.
import { createWrapper } from "@parcel/watcher/wrapper"
import nativePath, { win32 as path } from "path"
import { subscribeWindows } from "../../src/file/watcher-windows"

const root = "C:\\project"

async function subscription(ignore: string[]) {
  const received: ParcelWatcher.Event[] = []
  const errors: (Error | null)[] = []
  let emit: ParcelWatcher.SubscribeCallback = () => {}
  let native: { ignorePaths?: string[]; ignoreGlobs?: string[]; backend?: string } = {}
  let stopped = false
  const watcher = createWrapper({
    async subscribe(_dir: string, callback: ParcelWatcher.SubscribeCallback, options: typeof native) {
      emit = callback
      native = options
    },
    async unsubscribe() {
      stopped = true
    },
  })
  const sub = await subscribeWindows(
    watcher,
    root,
    (error, events) => {
      errors.push(error)
      received.push(...events)
    },
    { ignore, backend: "windows" },
  )
  return {
    native,
    received,
    errors,
    sub,
    stopped: () => stopped,
    emit: (files: string[], type: ParcelWatcher.EventType = "create") =>
      emit(
        null,
        files.map((file) => ({ path: path.join(root, file), type })),
      ),
    error: (error: Error) => emit(error, undefined as unknown as ParcelWatcher.Event[]),
  }
}

describe("Windows watcher JavaScript ignores", () => {
  test("keeps literal and protected paths native without native regular expressions", async () => {
    const protectedPath = path.join(root, "private", "data")
    const s = await subscription(["node_modules", "cache/file.txt", protectedPath, "**/*.log", "**/tmp/**"])
    expect(s.native.ignoreGlobs).toBeUndefined()
    expect(s.native.ignorePaths).toEqual([
      nativePath.resolve(root, "node_modules"),
      nativePath.resolve(root, "cache/file.txt"),
      nativePath.resolve(root, protectedPath),
    ])
    expect(s.native.backend).toBe("windows")
    await s.sub.unsubscribe()
    expect(s.stopped()).toBe(true)
  })

  test("filters glob, dot, nested, braces and extglob matches", async () => {
    const s = await subscription(["**/*.log", "**/tmp/**", "**/*.{swp,swo}", "**/@(cache|build)"])
    s.emit([
      "a.log",
      ".hidden.log",
      "nested/.hidden/a.log",
      "nested/tmp/a.txt",
      "a.swp",
      "a.swo",
      "nested/cache",
      "a.ts",
      "nested/.keep",
    ])
    expect(s.received.map((e) => path.relative(root, e.path))).toEqual(["a.ts", "nested\\.keep"])
  })

  test("suppresses descendants of ignored directories for all event types", async () => {
    const s = await subscription(["**/cache-*", "*.log"])
    for (const type of ["create", "update", "delete"] as const) {
      s.emit(["nested/cache-data/deep/file.txt", "root.log/child.txt", "nested/keep.log", "cacheable/file.txt"], type)
    }
    expect(s.received).toHaveLength(6)
    expect(s.received.every((e) => e.path.endsWith("keep.log") || e.path.endsWith("cacheable\\file.txt"))).toBe(true)
  })

  test("uses independent upstream negation semantics rather than ordered ignore rules", async () => {
    const s = await subscription(["!keep.txt", "**/*.log"])
    s.emit(["keep.txt", "other.txt", "other.log"])
    expect(s.received.map((e) => path.basename(e.path))).toEqual(["keep.txt"])
  })

  test("handles long Unicode relative paths exceeding the native UTF-8 crash threshold", async () => {
    const s = await subscription(["**/*.log", "**/cache-*"])
    const directory = `${"\u7814".repeat(50)}/${"\u7a76".repeat(50)}`
    const file = `${directory}/paper.txt`
    expect(Buffer.byteLength(file)).toBeGreaterThan(302)
    expect(file.length).toBeLessThan(260)
    s.emit([file, `${directory}/debug.log`, `${directory}/cache-data/result.txt`])
    expect(s.received).toEqual([{ path: path.join(root, file), type: "create" }])
  })

  test("forwards callback errors without reading invalid events", async () => {
    const s = await subscription(["**/*.log"])
    const error = new Error("watch failed")
    s.error(error)
    expect(s.errors).toEqual([error])
    expect(s.received).toEqual([])
  })

  test.skipIf(process.platform !== "win32")(
    "native long Unicode regression stays in a child process",
    async () => {
      const child = Bun.spawn(
        [process.execPath, nativePath.resolve(import.meta.dir, "../fixture/watcher-windows.ts")],
        {
          stdout: "pipe",
          stderr: "pipe",
          timeout: 15_000,
        },
      )
      const [code, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ])
      expect({ code, stderr }).toEqual({ code: 0, stderr: "" })
      expect(stdout.trim()).toBe("native Unicode create/update/delete passed")
    },
    20_000,
  )
})
