import { expect, test } from "bun:test"
import { decorateWorkspaceLinks, openWorkspaceLink, renderMarkdownLink } from "@opencode-ai/ui/markdown-link"
import { createMarkdownParser } from "@opencode-ai/ui/context/marked"
import { createPathHelpers } from "../../context/file/path"
import { handoffPreview, takePreview } from "./handoff"

test("manager preview handoff is server-bound, directory-bound and single-use", () => {
  const source = { type: "http" as const, http: { url: "https://a.invalid" } }
  const other = { type: "http" as const, http: { url: "https://b.invalid" } }
  const target = { path: "report.md", selection: { start: 2, end: 5 } }
  handoffPreview(source, "/work", target)
  expect(takePreview(other, "/work")).toBeUndefined()
  expect(takePreview(source, "/work")).toEqual(target)
  expect(takePreview(source, "/work")).toBeUndefined()
  handoffPreview(source, "/work", { path: "other.md", reveal: true })
  expect(takePreview(source, "/elsewhere")).toBeUndefined()
})

test("Markdown Windows targets round-trip through the current workspace tab", async () => {
  const directory = "D:\\Project"
  const paths = createPathHelpers(() => directory)
  const opened: string[] = []
  const workspace = { directory, open: (path: string) => opened.push(paths.tab(path)) }
  const root = document.createElement("div")
  root.innerHTML = await createMarkdownParser().parse(
    String.raw`[report](<D:\Project\My Report.md>) [source](file:///d:/project/a.ts#L4) [outside](D:/other/x)`,
  )
  decorateWorkspaceLinks(root, directory)
  root.addEventListener("click", (event) => openWorkspaceLink(event.target, workspace))
  root.querySelectorAll("button").forEach((button) => button.click())
  expect(opened.map(paths.pathFromTab)).toEqual(["My Report.md", "a.ts"])
})

test("a nested label click opens only a file in the current server workspace", () => {
  const opened: string[] = []
  const workspace = { directory: "/remote/project", open: (path: string) => opened.push(path) }
  const root = document.createElement("div")
  root.innerHTML = ["/remote/project/docs/file.md", "../outside", "custom:launch", "https://example.org"].map(
    (href) => renderMarkdownLink(href, null, "<code>label</code>"),
  ).join("")
  decorateWorkspaceLinks(root, workspace.directory)
  expect(root.querySelectorAll("button")).toHaveLength(1)
  expect(root.querySelectorAll("a[href]")).toHaveLength(1)
  root.addEventListener("click", (event) => openWorkspaceLink(event.target, workspace))
  const label = root.querySelector<HTMLElement>("button code")!
  label.click()
  workspace.directory = "/another/project"
  label.click()
  expect(opened).toEqual(["docs/file.md"])
})
