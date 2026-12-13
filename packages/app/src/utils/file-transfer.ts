import type { ServerConnection } from "@/context/server"
import { transferEndpoint } from "./server"

const limit = 16 * 1024 * 1024
const binary = "application/octet-stream"

export function fileTransfer(
  server: ServerConnection.HttpBase,
  directory: string,
  send: (url: string, init: RequestInit) => Promise<Response> = globalThis.fetch,
) {
  async function request(path: string, body?: File) {
    if (!directory) throw new Error("Select a project first")
    const query = new URLSearchParams({ directory, path })
    const endpoint = transferEndpoint(server)
    const headers = new Headers({ authorization: endpoint.authorization })
    if (body) {
      query.set("size", String(body.size))
      headers.set("Content-Type", binary)
    }
    const response = await send(`${endpoint.base}/file/transfer?${query}`, {
      method: body ? "PUT" : "GET",
      headers,
      body,
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(120_000),
    })
    if (body ? response.status === 204 : response.status === 200 && response.headers.get("content-type") === binary)
      return response
    await response.body?.cancel()
    if (response.status === 409) throw new Error("File already exists. Rename the local file before uploading.")
    if ([401, 403].includes(response.status)) throw new Error("Check the server password and selected project.")
    if (response.status === 400)
      throw new Error(
        "Check the path, permissions and 16 MiB limit. Hidden files and configuration paths are protected.",
      )
    throw new Error(`File transfer unavailable (HTTP ${response.status}). Check the server version.`)
  }

  return {
    async upload(folder: string, file: File) {
      if (file.size > limit) throw new Error("File exceeds 16 MiB")
      if (!file.name || /[\\/]/.test(file.name)) throw new Error("Invalid file name")
      await request(folder ? `${folder.replaceAll("\\", "/")}/${file.name}` : file.name, file)
    },
    async download(path: string) {
      const response = await request(path.replaceAll("\\", "/"))
      const length = response.headers.get("content-length")
      const reader = response.body?.getReader()
      if (!reader) throw new Error("Missing download body")
      let size = 0
      try {
        const capacity = length === null ? limit : Number(length)
        if (!Number.isSafeInteger(capacity) || capacity < 0 || capacity > limit)
          throw new Error("Invalid size or file exceeds 16 MiB")
        const bytes = new Uint8Array(capacity)
        while (true) {
          const chunk = await reader.read()
          if (chunk.done) break
          if (size + chunk.value.byteLength > capacity)
            throw new Error("Unexpected download size or file exceeds 16 MiB")
          bytes.set(chunk.value, size)
          size += chunk.value.byteLength
        }
        if (length !== null && size !== Number(length)) throw new Error("Incomplete download")
        return new Blob([bytes.subarray(0, size)], { type: binary })
      } finally {
        await reader.cancel()
      }
    },
  }
}
