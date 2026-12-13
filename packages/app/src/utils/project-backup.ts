import type { ServerConnection } from "@/context/server"
import { authTokenFromCredentials, transferEndpoint } from "./server"

type Connection = { server: ServerConnection.HttpBase; fetch?: typeof fetch; directory: string; path: string }
type Snapshot = { filesUpdatedAt: number | null; sessionsUpdatedAt: number | null; files: number; sessions: number }
export type ProjectPreview = {
  package: Snapshot & { name: string; identity: string; createdAt: number }
  candidates: string[]
  directory: string | null
  action: "select-target" | "create" | "merge" | "replace"
  local: Snapshot | null
  previewToken: string | null
  warnings: string[]
}

export function isAbsoluteProjectPath(path: string) {
  return (
    !path.includes("\0") && (path.startsWith("/") || /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\]+\\[^\\]+/.test(path))
  )
}

export async function inspectProject(input: Connection & { destination?: string }) {
  return parseProjectPreview(
    await requestProject(input, "backup/inspect", {
      path: input.path,
      ...(input.destination ? { directory: input.destination } : {}),
    }),
  )
}

export async function transferProject(
  input: Connection &
    (
      | { mode: "backup" }
      | {
          mode: "restore"
          destination: string
          restoreMode?: "merge" | "replace"
          verify?: boolean
          safetyBackup?: boolean
          previewToken?: string
        }
    ),
) {
  if (input.mode === "restore" && input.restoreMode === "replace" && !input.previewToken?.trim())
    throw new Error("完整替换前请先重新读取迁移包并确认预览。")
  const data = await requestProject(
    input,
    input.mode,
    input.mode === "backup"
      ? { path: input.path }
      : {
          path: input.path,
          directory: input.destination,
          mode: input.restoreMode ?? "merge",
          verify: input.verify ?? false,
          safetyBackup: input.safetyBackup ?? false,
          ...(input.previewToken ? { previewToken: input.previewToken } : {}),
        },
  )
  return projectResult(data, input.mode)
}

function projectResult(data: unknown, mode: "backup" | "restore") {
  if (!record(data) || !count(data.sessions) || !count(data.files) || !strings(data.warnings)) {
    throw new Error("服务器返回了无效的迁移结果。")
  }
  const target = mode === "backup" ? data.path : data.directory
  const safetyPath = mode === "restore" ? data.safetyPath : null
  if (!absolute(target) || (safetyPath !== null && !absolute(safetyPath))) {
    throw new Error("服务器返回了无效的目标或安全备份路径。")
  }
  const result = {
    target,
    sessions: data.sessions,
    files: data.files,
    warnings: data.warnings,
    safetyPath,
  }
  if (mode === "backup") return { ...result, skippedSessions: 0, skippedFiles: 0 }
  if (!count(data.skippedSessions) || !count(data.skippedFiles)) throw new Error("服务器返回了无效的迁移结果。")
  return { ...result, skippedSessions: data.skippedSessions, skippedFiles: data.skippedFiles }
}

export async function syncProject(input: {
  source: ServerConnection.HttpBase
  target: ServerConnection.HttpBase
  directory: string
  destination: string
  fetch?: (request: Request) => Promise<Response>
  signal?: AbortSignal
  progress?: (message: string) => void
}) {
  if (!absolute(input.directory) || !absolute(input.destination)) throw new Error("请填写两端的项目绝对路径。")
  const endpoints = [transferEndpoint(input.source), transferEndpoint(input.target)] as const
  if (endpoints[0].base === endpoints[1].base) throw new Error("请选择另一台服务器。")

  const peer = (side: 0 | 1) => {
    const endpoint = endpoints[side]
    let id = ""
    async function request(action: string, payload?: object, offset?: number, bytes?: Uint8Array<ArrayBuffer>) {
      const url = new URL(`${endpoint.base}/project/transfer/${action}`)
      if (side === 0) url.searchParams.set("directory", input.directory)
      const headers = new Headers({ authorization: endpoint.authorization })
      if (offset !== undefined) {
        url.searchParams.set("offset", String(offset))
        headers.set("x-opencode-transfer", id)
      }
      if (payload || bytes) headers.set("content-type", bytes ? "application/octet-stream" : "application/json")
      const timeout = AbortSignal.timeout(action === "close" ? 5000 : action === "chunk" ? 120_000 : 900_000)
      const response = await (input.fetch ?? fetch)(
        new Request(url, {
          method: bytes ? "PUT" : payload ? "POST" : "GET",
          headers,
          body: bytes ?? JSON.stringify(payload),
          redirect: "error",
          cache: "no-store",
          credentials: "omit",
          signal: input.signal && action !== "close" ? AbortSignal.any([input.signal, timeout]) : timeout,
        }),
      )
      if (response.ok) return response
      const error: unknown = await response.json().catch(() => undefined)
      const message =
        record(error) && text(error.message) ? error.message : `HTTP ${response.status}，请确认两端版本支持直接同步。`
      throw new Error(`${side === 0 ? "源" : "目标"}服务器：${message}`)
    }
    return {
      async open(payload: object) {
        const data: unknown = await (await request("open", payload)).json().catch(() => undefined)
        if (
          !record(data) ||
          !text(data.id) ||
          !/^[a-f0-9-]{36}$/.test(data.id) ||
          !count(data.size) ||
          !data.size ||
          data.size > 10 * 1024 ** 3 ||
          !text(data.sha256) ||
          !/^[a-f0-9]{64}$/.test(data.sha256) ||
          data.block !== 2 * 1024 ** 2
        )
          throw new Error("迁移协议不匹配，请检查两端服务器版本。")
        id = data.id
        return { size: data.size, sha256: data.sha256, block: data.block }
      },
      request,
      async merge() {
        const result = await request("merge", { id, directory: input.destination })
        return projectResult(await result.json(), "restore")
      },
      async close() {
        if (id) await request("close", { id })
      },
    }
  }
  const source = peer(0)
  const target = peer(1)
  try {
    input.progress?.("正在导出项目与会话…")
    const archive = await source.open({ role: "source" })
    const receiving = await target.open({ role: "target", sha256: archive.sha256, size: archive.size })
    if (receiving.size !== archive.size || receiving.sha256 !== archive.sha256)
      throw new Error("目标端迁移信息不匹配。")
    for (let offset = 0; offset < archive.size; offset += archive.block) {
      const response = await source.request("chunk", undefined, offset)
      const size = Math.min(archive.block, archive.size - offset)
      if (response.headers.get("content-type") !== "application/octet-stream" || !response.body)
        throw new Error("无效的迁移数据。")
      const bytes = new Uint8Array(size)
      const reader = response.body.getReader()
      let used = 0
      try {
        while (true) {
          const part = await reader.read()
          if (part.done) break
          if (used + part.value.length > size) throw new Error("迁移数据超出预期大小。")
          bytes.set(part.value, used)
          used += part.value.length
        }
      } finally {
        await reader.cancel()
      }
      if (used !== size) throw new Error("迁移数据不完整，已停止。")
      if ((await target.request("chunk", undefined, offset, bytes)).status !== 204)
        throw new Error("目标端未确认接收。")
      input.progress?.(`已传输 ${Math.floor((100 * (offset + size)) / archive.size)}%`)
    }
    input.progress?.("正在校验、备份并增量合并，请勿关闭…")
    return await target.merge().catch((error) => {
      throw new Error(`${error instanceof Error ? error.message : String(error)} 请先核对目标端状态，不要盲目重试。`)
    })
  } finally {
    await Promise.allSettled([source.close(), target.close()])
  }
}

export function parseProjectPreview(data: unknown): ProjectPreview {
  if (
    !record(data) ||
    !snapshot(data.package) ||
    !text(data.package.name) ||
    !text(data.package.identity) ||
    !timestamp(data.package.createdAt) ||
    !strings(data.candidates) ||
    !data.candidates.every(absolute) ||
    (data.directory !== null && !absolute(data.directory)) ||
    (data.local !== null && !snapshot(data.local)) ||
    !strings(data.warnings) ||
    (data.action !== "select-target" &&
      data.action !== "create" &&
      data.action !== "merge" &&
      data.action !== "replace") ||
    (data.previewToken !== null && !text(data.previewToken)) ||
    (data.action === "select-target" ? data.previewToken !== null : !absolute(data.directory)) ||
    ((data.action === "merge" || data.action === "replace") && data.local === null) ||
    (data.action === "replace" && !text(data.previewToken))
  ) {
    throw new Error("服务器返回了无效的迁移预览，请重新读取迁移包。")
  }
  return {
    package: {
      name: data.package.name,
      identity: data.package.identity,
      createdAt: data.package.createdAt,
      files: data.package.files,
      sessions: data.package.sessions,
      filesUpdatedAt: data.package.filesUpdatedAt,
      sessionsUpdatedAt: data.package.sessionsUpdatedAt,
    },
    candidates: data.candidates,
    directory: data.directory,
    action: data.action,
    local: data.local,
    previewToken: data.previewToken as string | null,
    warnings: data.warnings,
  }
}

export function compareProjectTime(packageTime: number | null, localTime: number | null) {
  if (packageTime === null || localTime === null) return "unknown"
  if (packageTime === localTime) return "same"
  return packageTime > localTime ? "package" : "local"
}

export function compareProjectSnapshots(pack: Snapshot, local: Snapshot) {
  const files = compareProjectTime(pack.filesUpdatedAt, local.filesUpdatedAt)
  const sessions = compareProjectTime(pack.sessionsUpdatedAt, local.sessionsUpdatedAt)
  if ((files === "package" && sessions === "local") || (files === "local" && sessions === "package")) return "mixed"
  if (files === "unknown" || sessions === "unknown") return "unknown"
  if (files === "same") return sessions
  if (sessions === "same") return files
  return files
}

export function formatProjectTime(value: number | null) {
  return value === null ? "未知 / 无记录" : new Date(value).toISOString().replace("T", " ").replace("Z", " UTC")
}

async function requestProject(input: Connection, endpoint: string, body: object): Promise<unknown> {
  const url = new URL(`${input.server.url.replace(/\/+$/, "")}/project/${endpoint}`)
  url.searchParams.set("directory", input.directory)
  const headers = new Headers({ "Content-Type": "application/json" })
  if (input.server.password) {
    headers.set(
      "Authorization",
      `Basic ${authTokenFromCredentials({ ...input.server, password: input.server.password })}`,
    )
  }
  const response = await (input.fetch ?? fetch)(
    new Request(url, { method: "POST", headers, body: JSON.stringify(body) }),
  )
  const data: unknown = await response.json().catch(() => undefined)
  if (!response.ok) {
    throw new Error(record(data) && typeof data.message === "string" ? data.message : `请求失败 (${response.status})`)
  }
  return data
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}
function absolute(value: unknown): value is string {
  return text(value) && isAbsoluteProjectPath(value)
}
function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}
function timestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 8_640_000_000_000_000
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}
function snapshot(value: unknown): value is Snapshot & Record<string, unknown> {
  return (
    record(value) &&
    count(value.files) &&
    count(value.sessions) &&
    (value.filesUpdatedAt === null || timestamp(value.filesUpdatedAt)) &&
    (value.sessionsUpdatedAt === null || timestamp(value.sessionsUpdatedAt))
  )
}
