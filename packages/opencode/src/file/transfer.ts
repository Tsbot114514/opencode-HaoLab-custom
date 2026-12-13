import { Effect, Schema, Stream } from "effect"
import { constants } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"

export const limit = 16 * 1024 * 1024

export class TransferError extends Schema.TaggedErrorClass<TransferError>()("TransferError", {
  message: Schema.String,
  conflict: Schema.optional(Schema.Boolean),
}) {}

function invalid(name: string) {
  return (
    !name ||
    name.startsWith(".") ||
    /[. ]$|[\\:*?"<>|\x00-\x1f]/.test(name) ||
    /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)/i.test(name) ||
    /^(opencode|haolab|haolabcode|tui)\.jsonc?$/i.test(name)
  )
}

async function destination(directory: string, relative: string) {
  const parts = relative.split("/")
  if (parts.some(invalid)) throw new TransferError({ message: "Invalid or protected project path" })
  const root = await fs.realpath(directory)
  const parent = path.join(root, ...parts.slice(0, -1))
  // Reject aliases as well as escapes: a junction could point back into .opencode.
  if (
    root === path.parse(root).root ||
    root.split(path.sep).some((part) => /^\.(opencode|haolab|haolabcode|git|agents)$/i.test(part)) ||
    (await fs.realpath(parent)) !== parent
  ) {
    throw new TransferError({ message: "Choose a regular project folder" })
  }
  return path.join(root, relative)
}

function failure(error: unknown) {
  if (error instanceof TransferError) return error
  if (error instanceof Error && "code" in error && error.code === "EEXIST") {
    return new TransferError({ message: "File already exists", conflict: true })
  }
  return new TransferError({ message: "File unavailable or access denied" })
}

export const upload = Effect.fn("File.upload")(function* <E>(
  directory: string,
  relative: string,
  size: number,
  body: Stream.Stream<Uint8Array, E>,
) {
  const mismatch = new TransferError({ message: "Invalid upload size (maximum 16 MiB)" })
  if (!Number.isSafeInteger(size) || size < 0 || size > limit) return yield* mismatch
  const bytes = Buffer.alloc(size)
  let used = 0
  yield* body.pipe(
    Stream.mapError(() => mismatch),
    Stream.runForEach((chunk) => {
      if (used + chunk.length > size) return Effect.fail(mismatch)
      bytes.set(chunk, used)
      used += chunk.length
      return Effect.void
    }),
  )
  if (used !== size) return yield* mismatch
  yield* Effect.tryPromise({
    try: async () => {
      const target = await destination(directory, relative)
      const temp = path.join(path.dirname(target), `.upload-${randomUUID()}`)
      const file = await fs.open(temp, "wx", 0o600)
      try {
        if ((await fs.realpath(temp)) !== temp) throw new TransferError({ message: "Folder changed" })
        await file.writeFile(bytes)
        // link publishes a complete file atomically and never replaces a concurrent creation.
        const opened = await file.stat({ bigint: true })
        const current = await fs.lstat(temp, { bigint: true })
        if (opened.dev !== current.dev || opened.ino !== current.ino || (await fs.realpath(temp)) !== temp) {
          throw new TransferError({ message: "Folder changed" })
        }
        await fs.link(temp, target)
      } finally {
        await file.close()
        if ((await fs.realpath(temp)) === temp) await fs.unlink(temp)
      }
    },
    catch: failure,
  })
})

export const download = Effect.fn("File.download")(function* (directory: string, relative: string) {
  return yield* Effect.tryPromise({
    try: async () => {
      const target = await destination(directory, relative)
      const before = await fs.lstat(target, { bigint: true })
      const changed = new TransferError({ message: "Not a regular file or file changed" })
      if (!before.isFile() || (await fs.realpath(target)) !== target) throw changed
      const file = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const stat = await file.stat({ bigint: true })
        if (stat.dev !== before.dev || stat.ino !== before.ino || (await fs.realpath(target)) !== target) throw changed
        if (stat.size > limit) throw new TransferError({ message: "File exceeds 16 MiB" })
        const bytes = Buffer.alloc(Number(stat.size) + 1)
        let used = 0
        while (used < bytes.length) {
          const { bytesRead } = await file.read(bytes, used, bytes.length - used, used)
          if (!bytesRead) break
          used += bytesRead
        }
        if (used !== Number(stat.size)) throw changed
        return bytes.subarray(0, used)
      } finally {
        await file.close()
      }
    },
    catch: failure,
  })
})

export * as Transfer from "./transfer"
