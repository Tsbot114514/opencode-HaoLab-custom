import { Global } from "@opencode-ai/core/global"
import fs from "node:fs/promises"
import path from "node:path"
import { ProjectBackup } from "./backup"

export const block = 2 * 1024 ** 2
const maximum = 10 * 1024 ** 3
const expiry = 15 * 60_000

type Entry = {
  role: "source" | "target"
  directory: string
  file: string
  size: number
  sha256: string
  offset: number
  busy: boolean
  timer: NodeJS.Timeout
}

// Transfer IDs are local to one authenticated server. Neither peer supplies an archive path or URL.
export function create() {
  const entries = new Map<string, Entry>()
  let starting = 0

  async function discard(id: string) {
    const entry = entries.get(id)
    if (!entry) return
    if (entry.busy) throw new Error("Project transfer in progress")
    entries.delete(id)
    clearTimeout(entry.timer)
    await fs.rm(path.dirname(entry.file), { recursive: true, force: true })
  }

  async function open(
    directory: string,
    input: { role: "source"; active: ReadonlySet<string> } | { role: "target"; size: number; sha256: string },
  ) {
    if (entries.size + starting >= 4) throw new Error("Too many project transfers")
    starting++
    try {
      const temp = await fs.mkdtemp(path.join(await fs.realpath(Global.Path.data), ".project-transfer-"))
      const file = path.join(temp, "project.zip")
      try {
        if (input.role === "source") await ProjectBackup.backup({ directory, path: file, active: input.active })
        const size = input.role === "source" ? (await fs.stat(file)).size : input.size
        if (!Number.isSafeInteger(size) || size <= 0 || size > maximum)
          throw new Error("Invalid archive size (10 GiB max)")
        const sha256 = input.role === "source" ? await ProjectBackup.fileHash(file) : input.sha256
        if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Invalid archive checksum")
        if (input.role === "target") await fs.writeFile(file, "", { flag: "wx", mode: 0o600 })
        const id = crypto.randomUUID()
        const timer = setTimeout(() => void discard(id).catch(() => undefined), expiry).unref()
        entries.set(id, { role: input.role, directory, file, size, sha256, offset: 0, busy: false, timer })
        return { id, size, sha256, block }
      } catch (error) {
        await fs.rm(temp, { recursive: true, force: true })
        throw error
      }
    } finally {
      starting--
    }
  }

  async function use<T>(id: string, directory: string, role: Entry["role"], run: (entry: Entry) => Promise<T>) {
    const entry = entries.get(id)
    if (!entry || entry.directory !== directory || entry.role !== role)
      throw new Error("Invalid or expired project transfer")
    if (entry.busy) throw new Error("Project transfer in progress")
    entry.busy = true
    try {
      return await run(entry)
    } finally {
      entry.busy = false
      if (entries.has(id)) entry.timer.refresh()
      else clearTimeout(entry.timer)
    }
  }

  return {
    open,
    discard,
    read(id: string, directory: string, offset: number) {
      return use(id, directory, "source", async (entry) => {
        if (offset < 0 || offset >= entry.size || offset % block !== 0) throw new Error("Invalid block offset")
        const bytes = Buffer.alloc(Math.min(block, entry.size - offset))
        const file = await fs.open(entry.file, "r")
        try {
          let used = 0
          while (used < bytes.length) {
            const result = await file.read(bytes, used, bytes.length - used, offset + used)
            if (!result.bytesRead) throw new Error("Incomplete archive")
            used += result.bytesRead
          }
          return bytes
        } finally {
          await file.close()
        }
      })
    },
    write(id: string, directory: string, offset: number, bytes: Uint8Array) {
      return use(id, directory, "target", async (entry) => {
        if (offset !== entry.offset || !bytes.length || bytes.length !== Math.min(block, entry.size - offset))
          throw new Error("Unexpected block offset or size")
        await fs.appendFile(entry.file, bytes)
        entry.offset += bytes.length
      })
    },
    merge<T>(id: string, directory: string, apply: (file: string) => Promise<T>) {
      return use(id, directory, "target", async (entry) => {
        if (entry.offset !== entry.size || (await ProjectBackup.fileHash(entry.file)) !== entry.sha256)
          throw new Error("Incomplete or corrupted project transfer")
        // Consume before applying: a lost response must never cause a second merge.
        entries.delete(id)
        try {
          return await apply(entry.file)
        } finally {
          await fs.rm(path.dirname(entry.file), { recursive: true, force: true })
        }
      })
    },
  }
}

export * as ProjectTransfer from "./transfer"
