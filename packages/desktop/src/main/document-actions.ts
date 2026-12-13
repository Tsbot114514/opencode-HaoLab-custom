import { lstat, realpath, writeFile } from "node:fs/promises"
import { basename, dirname, extname, join, parse, sep } from "node:path"
import type { DownloadedFile, WorkspaceFileAction } from "../preload/types"

type Shell = Pick<Electron.Shell, "openPath" | "showItemInFolder">
const extensions = new Set(["pdf", "docx", "xlsx", "pptx", "txt", "md", "png", "jpg", "jpeg", "webp", "gif"])
const windows = process.platform === "win32"

export async function workspaceFileAction(input: WorkspaceFileAction, shell: Shell) {
  if (input.action !== "open" && input.action !== "reveal") throw new Error("Invalid file action")
  if (typeof input.path !== "string") throw new Error("Expected a relative file path")
  const parts = input.path.split(/[\\/]/)
  if (!parts.every(safePart)) throw new Error("Invalid workspace path")
  const root = await localDirectory(input.directory)
  const file = join(root, ...parts)
  if (windows) await rejectLinks(root, parts)
  const target = await realpath(file)
  checkLocal(target)
  if (!target.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error("File outside workspace")
  const stat = await lstat(target)
  if (!stat.isFile()) throw new Error("Expected a regular file")
  if (input.action === "reveal") return shell.showItemInFolder(target)
  if (documentExtension(basename(file)) !== documentExtension(basename(target))) throw new Error("Changed file type")
  if (!windows && (stat.mode & 0o111) !== 0) throw new Error("Cannot open executable files")
  const error = await shell.openPath(target)
  if (error) throw new Error(error)
}

export async function openDownloadedFile(
  input: DownloadedFile,
  shell: Shell,
  choose: (name: string, extension: string) => Promise<string | undefined>,
) {
  const extension = documentExtension(input.name)
  if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength > 16 * 1024 * 1024)
    throw new Error("Expected a download of at most 16 MiB")
  const selected = await choose(input.name, extension)
  if (!selected) return
  checkLocal(selected)
  const name = basename(selected)
  if (documentExtension(name) !== extension) throw new Error("Keep the original file extension")
  const target = join(await localDirectory(dirname(selected)), name)
  await writeFile(target, input.bytes, { flag: "wx", mode: 0o600 })
  await workspaceFileAction({ directory: dirname(target), path: name, action: "open" }, shell)
}

function safePart(name: string) {
  if (!name || /[<>:"/\\|?*\p{Cc}\p{Cf}]|[. ]$/u.test(name)) return false
  return !/^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3]) *(?:\.|$)/i.test(name)
}

function documentExtension(name: string) {
  if (typeof name !== "string" || !safePart(name) || name.startsWith(".") || name.trim() !== name || name.length > 255)
    throw new Error("Invalid document name")
  const extension = extname(name).slice(1).toLowerCase()
  if (!extensions.has(extension)) throw new Error("Unsupported document type")
  return extension
}

function checkLocal(path: string) {
  const absolute = windows ? /^[a-z]:[\\/]/i : /^\/(?![\\/])/
  if (typeof path !== "string" || !absolute.test(path)) throw new Error("Expected an absolute local path")
}

async function localDirectory(directory: string) {
  checkLocal(directory)
  const root = parse(directory).root
  const parts = directory.slice(root.length).split(/[\\/]/).filter(Boolean)
  if (!parts.every(safePart)) throw new Error("Invalid local directory")
  if (windows) await rejectLinks(root, parts)
  const path = await realpath(directory)
  checkLocal(path)
  if (!(await lstat(path)).isDirectory()) throw new Error("Expected a directory")
  return path
}

// On Windows, following even an intermediate link can initiate a UNC connection.
async function rejectLinks(root: string, parts: string[]) {
  let path = root
  for (const part of parts) {
    path = join(path, part)
    if ((await lstat(path)).isSymbolicLink()) throw new Error("Linked paths are not supported")
  }
}
