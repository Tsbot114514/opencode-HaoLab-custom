import { expect, test } from "bun:test"
import { workspaceActions, workspacePath, workspaceTarget } from "./markdown-link"

test.each([
  ["/srv/project", "./docs/a%20b.md#L2", "docs/a b.md"],
  ["/srv/project", "/srv/project/src/a.ts", "src/a.ts"],
  ["D:\\Project", "file:///d:/project/report.pdf", "report.pdf"],
  ["D:\\Project", "d:\\Project\\notes.txt", "notes.txt"],
  ["D:\\Project", "file://D:/Project/docs/a%20b.md#L5", "docs/a b.md"],
  ["D:\\Project", "/d:/PROJECT/docs/a.md", "docs/a.md"],
])("resolves %s + %s", (root, href, path) => expect(workspacePath(root, href)).toBe(path))

test.each([
  "D:/Project-other/x", "D:/Project/../x", "file:////host/share/x", "\\\\host\\share\\x", "D:relative",
  "aux.txt", "nested/COM1 .md", "lpt\u00b9", ".. /file", "x:stream", "file%3Astream", "dir/", "./__proto__",
])("rejects ambiguous Windows targets: %s", (href) => {
  expect(workspacePath("D:\\Project", href)).toBeUndefined()
})

test.each(["../x", "%2e%2e%5cx", "%252e%252e/x", "/srv/project-other/x", "//host/x", "file://host/x", "D:/x", "data:text/plain,ok", "javascript:alert(1)", "mailto:x", "#L2", "%00x", "x%zz"])("rejects %s", (href) => {
  expect(workspacePath("/srv/project", href)).toBeUndefined()
})

test("resolves line selections relative to the Markdown document", () => {
  expect(workspaceTarget("/work", "../资料/记录%20一.md#L30-L50", "docs/notes/index.md")).toEqual({
    path: "docs/资料/记录 一.md",
    selection: { start: 30, end: 50 },
  })
  expect(workspaceTarget("D:\\Work", "D:\\Work\\源 码.ts:42", "docs/index.md")).toEqual({
    path: "源 码.ts",
    selection: { start: 42, end: 42 },
  })
  expect(workspacePath("/work", "./report.pdf", "docs/index.md")).toBe("docs/report.pdf")
})

test("rejects root escapes, schemes and invalid selections with a document base", () => {
  for (const href of ["../../file", "../%2e%2e%5cfile", "javascript:42", "data:text/plain,x", "a.ts:0", "a.ts#L7-L2"]) {
    expect(workspaceTarget("/work", href, "docs/index.md")).toBeUndefined()
  }
  expect(workspacePath("/work", "file", "../other/index.md")).toBeUndefined()
})

test("forwards selections only to the internal action and honors provider restrictions", () => {
  const calls: unknown[][] = []
  const record = (...args: unknown[]) => calls.push(args)
  const workspace = { directory: "/work", open: record, external: record, reveal: record }
  const file = workspaceTarget(workspace.directory, "report.md#L2")!
  const actions = workspaceActions(workspace, file)
  actions.open?.()
  actions.external?.()
  actions.reveal?.()
  expect(calls).toEqual([["report.md", { start: 2, end: 2 }], ["report.md"], ["report.md"]])
  const restricted = workspaceActions({ ...workspace, previewable: () => false, externalAllowed: () => false }, file)
  expect(restricted.open).toBeUndefined()
  expect(restricted.external).toBeUndefined()
  expect(restricted.reveal).toBeDefined()
})

test("blocks external script and executable actions even with provider approval", () => {
  const workspace = { directory: "/work", open() {}, external() {}, externalAllowed: () => true }
  for (const href of ["setup.PS1", "report.pdf.cmd#L4", "run.sh", "test.js:2", "app.exe", "file.lnk", "evil.desktop"]) {
    const file = workspaceTarget(workspace.directory, href)!
    expect(workspaceActions(workspace, file).external).toBeUndefined()
  }
})
