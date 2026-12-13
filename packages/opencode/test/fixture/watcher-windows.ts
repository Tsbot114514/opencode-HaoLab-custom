import assert from "node:assert/strict"
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import watcher from "@parcel/watcher"
import { subscribeWindows } from "../../src/file/watcher-windows"

// Run only as a child: a native regression must never take down the test runner or backend.
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "watcher-unicode-")))
const directory = `${"\u7814".repeat(48)}/${"\u7a76".repeat(48)}`
const files = [
  `${directory}/paper123.txt`,
  `${directory}/paper1234567890123.txt`,
  `${directory}/${"\u8bfe".repeat(15)}13.docx`,
]
assert.deepEqual(
  files.map((file) => Buffer.byteLength(file)),
  [302, 312, 342],
)
const pending = new Map<string, () => void>()
const timer = setTimeout(() => {
  console.error("native Unicode watcher timed out")
  process.exit(1)
}, 10_000)
try {
  await mkdir(path.join(root, directory), { recursive: true })
  const sub = await subscribeWindows(
    watcher,
    root,
    (error, events) => {
      assert.ifError(error)
      for (const event of events) pending.get(`${event.type}:${event.path}`)?.()
    },
    { backend: "windows", ignore: ["**/*.log", "**/tmp/**", "private"] },
  )
  try {
    for (const type of ["create", "update", "delete"] as const) {
      for (const file of files) {
        const absolute = path.join(root, file)
        const event = new Promise<void>((resolve) => pending.set(`${type}:${absolute}`, resolve))
        if (type === "delete") await rm(absolute)
        else await writeFile(absolute, type)
        await event
      }
    }
    console.log("native Unicode create/update/delete passed")
  } finally {
    await sub.unsubscribe()
  }
} finally {
  clearTimeout(timer)
  await rm(root, { recursive: true, force: true })
}
