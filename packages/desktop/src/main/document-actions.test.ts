import { afterAll, expect, mock, test } from "bun:test"
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openDownloadedFile, workspaceFileAction } from "./document-actions"

const root = await realpath(await mkdtemp(join(tmpdir(), "desktop-documents-")))
afterAll(() => rm(root, { recursive: true, force: true }))
const directory = join(root, "work")
await mkdir(directory)
const download = { name: "Report.PDF", bytes: new Uint8Array([0, 1, 255]) }

function shell() {
  return { openPath: mock(async (_path: string) => ""), showItemInFolder: mock((_path: string) => {}) }
}

test("open uses the canonical document path, reveal only selects a file", async () => {
  const os = shell()
  await mkdir(join(directory, "docs"))
  const file = join(directory, "docs", "My Slides.pptx")
  await writeFile(file, "slides")
  await workspaceFileAction({ directory, path: "docs/My Slides.pptx", action: "open" }, os)
  expect(os.openPath).toHaveBeenCalledWith(file)
  await writeFile(join(directory, "source.ts"), "code")
  await workspaceFileAction({ directory, path: "source.ts", action: "reveal" }, os)
  expect(os.showItemInFolder).toHaveBeenCalledWith(join(directory, "source.ts"))
  expect(os.openPath).toHaveBeenCalledTimes(1)
})

test("rejects absolute, UNC, traversal, sibling-prefix links and non-files even for reveal", async () => {
  const os = shell()
  const sibling = join(root, "work-other")
  await mkdir(sibling)
  await writeFile(join(sibling, "a.pdf"), "outside")
  await symlink(sibling, join(directory, "linked"), process.platform === "win32" ? "junction" : "dir")
  await mkdir(join(directory, "folder.pdf"))
  for (const path of ["../work-other/a.pdf", "linked/a.pdf", "folder.pdf", "C:/a.pdf", "/a.pdf", "\\\\host\\a.pdf"]) {
    await expect(workspaceFileAction({ directory, path, action: "reveal" }, os)).rejects.toThrow()
  }
  await expect(workspaceFileAction({ directory: "//host/share", path: "a.pdf", action: "open" }, os)).rejects.toThrow()
  expect(os.showItemInFolder).not.toHaveBeenCalled()
  expect(os.openPath).not.toHaveBeenCalled()
})

test("never launches scripts, shortcuts, executable files or macro-enabled formats", async () => {
  const os = shell()
  for (const path of ["a.js", "a.cmd", "a.exe", "a.pdf.lnk", "a.url", "a.desktop", "a.docm"]) {
    await writeFile(join(directory, path), "unsafe")
    await expect(workspaceFileAction({ directory, path, action: "open" }, os)).rejects.toThrow()
  }
  if (process.platform !== "win32") {
    await writeFile(join(directory, "run.txt"), "#!/bin/sh", { mode: 0o700 })
    await expect(workspaceFileAction({ directory, path: "run.txt", action: "open" }, os)).rejects.toThrow()
  }
  expect(os.openPath).not.toHaveBeenCalled()
})

test("invalid names and oversized transfers fail before prompting", async () => {
  const choose = mock(async () => undefined)
  for (const name of ["../a.pdf", "dir\\a.pdf", "a:stream.pdf", "NUL.pdf", "a\u202epdf.txt", "x.exe", "a.pdf."]) {
    await expect(openDownloadedFile({ ...download, name }, shell(), choose)).rejects.toThrow()
  }
  const bytes = new Uint8Array(16 * 1024 * 1024 + 1)
  await expect(openDownloadedFile({ ...download, bytes }, shell(), choose)).rejects.toThrow()
  expect(choose).not.toHaveBeenCalled()
})

test("cancellation does nothing, unsafe destinations and changed extensions fail", async () => {
  const os = shell()
  await openDownloadedFile(download, os, async () => undefined)
  for (const target of ["//host/share/a.pdf", join(root, "NUL.pdf"), join(root, "a.txt"), join(root, "a.exe")]) {
    await expect(openDownloadedFile(download, os, async () => target)).rejects.toThrow()
  }
  expect(os.openPath).not.toHaveBeenCalled()
})

test("writes exact bytes before opening, never overwrites or reopens an existing destination", async () => {
  const os = shell()
  const target = join(root, "renamed.pdf")
  const choose = mock(async () => target)
  os.openPath.mockImplementation(async (path) => {
    expect(path).toBe(target)
    expect([...await readFile(path)]).toEqual([...download.bytes])
    return ""
  })
  await openDownloadedFile(download, os, choose)
  expect(choose).toHaveBeenCalledWith(download.name, "pdf")
  await expect(openDownloadedFile({ ...download, bytes: new Uint8Array() }, os, choose)).rejects.toThrow()
  expect([...await readFile(target)]).toEqual([...download.bytes])
  expect(os.openPath).toHaveBeenCalledTimes(1)
})
