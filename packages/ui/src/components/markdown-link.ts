import type { WorkspaceLinkActions } from "../context/workspace-link"

export function webLink(href: string) {
  return /^https?:\/\//i.test(href) && URL.canParse(href)
}

export function renderMarkdownLink(href: string, title: string | null | undefined, label: string) {
  const attr = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")
  const tip = title ? ` title="${attr(title)}"` : ""
  if (webLink(href)) return `<a href="${attr(href)}"${tip} class="external-link" target="_blank" rel="noopener noreferrer">${label}</a>`
  return `<span data-workspace-href="${attr(href)}"${tip}>${label}</span>`
}

export function workspacePath(directory: string, href: string, base?: string): string | undefined {
  return workspaceTarget(directory, href, base)?.path
}

export function workspaceTarget(directory: string, href: string, base?: string) {
  if (!directory) return
  let path: string
  try {
    path = decodeURIComponent(href.split(/[?#]/, 1)[0]!).replaceAll("\\", "/")
  } catch {
    return
  }
  if (/^file:\/\/(?:\/(?!\/)|[a-z]:\/)/i.test(path)) path = path.slice(7)
  if (/^\/[a-z]:\//i.test(path)) path = path.slice(1)
  if (path.startsWith("//")) return

  const suffix = /:(\d+)$/.exec(path)
  if (suffix) {
    path = path.slice(0, suffix.index)
    if (/^[a-z][a-z0-9+-]*$/i.test(path)) return
  }
  const lines = suffix ?? /#L(\d+)(?:-L?(\d+))?$/i.exec(href)
  const start = Number(lines?.[1])
  const end = Number(lines?.[2] ?? start)
  if (lines && (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start)) return

  const root = directory.replaceAll("\\", "/").replace(/\/+$/, "") + "/"
  const windows = /^[a-z]:\//i.test(root) || root.startsWith("//")
  const absolute = /^(?:\/|[a-z]:\/)/i.test(path)
  if (absolute) {
    if (!(windows ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root))) return
    path = path.slice(root.length)
  }
  // The file-tab API decodes and normalizes its input again. Pass only unambiguous segments.
  if (/[:%?#"\x00-\x1f\x7f]/.test(path) || path.startsWith("/") || path.endsWith("/")) return
  if (windows && /[<>|*]/.test(path)) return
  if (!path || /(?:^|\/)\.{1,2}$/.test(path)) return
  const parts: string[] = []
  if (!absolute && base) {
    if (/^[\\/]|[:%?#]/.test(base)) return
    const document = workspacePath(directory, base)
    if (!document) return
    parts.push(...document.split("/").slice(0, -1))
  }
  const device = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3]) *(?:\.|$)/i
  for (const part of path.split("/")) {
    if (!part || part === ".") continue
    if (part === "..") {
      if (absolute || !base || !parts.pop()) return
      continue
    }
    if (windows && (/[. ]$/.test(part) || device.test(part))) return
    parts.push(part)
  }
  const file = parts.join("/")
  if (!file || Object.hasOwn(Object.prototype, file)) return
  return { path: file, selection: lines ? { start, end } : undefined }
}

function linkButton(href: string, title?: string) {
  const button = document.createElement("button")
  button.type = "button"
  button.dataset.workspaceHref = href
  button.title = title || href
  button.setAttribute("aria-haspopup", "dialog")
  button.setAttribute("aria-expanded", "false")
  return button
}

export function decorateWorkspaceLinks(root: HTMLElement, directory: string, base?: string) {
  for (const span of root.querySelectorAll<HTMLElement>("span[data-workspace-href]")) {
    const href = span.dataset.workspaceHref!
    if (span.closest("a, button") || !workspacePath(directory, href, base)) continue
    const button = linkButton(href, span.title)
    while (span.firstChild) button.appendChild(span.firstChild)
    span.replaceWith(button)
  }
}

export function inlinePath(code: Element) {
  if (code.closest("pre, a, button, [data-workspace-href]") || code.childElementCount) return
  const href = code.textContent?.trim()
  if (href && href.length <= 512 && /(?:[\\/]|\.[\p{L}\d]+(?:$|[:#]))/u.test(href)) return href
}

export function decorateInlinePaths(root: HTMLElement, workspace: WorkspaceLinkActions) {
  if (!workspace.exists) return
  const checks = new Map<string, Promise<boolean>>()
  let cancelled = false
  for (const code of root.querySelectorAll("code")) {
    const href = inlinePath(code)
    if (!href) continue
    const path = workspacePath(workspace.directory, href, workspace.base)
    if (!path) continue
    let check = checks.get(path)
    if (!check) {
      if (checks.size >= 8) continue
      check = workspace.exists(path).catch(() => false)
      checks.set(path, check)
    }
    void check.then((exists) => {
      if (!exists || cancelled || !root.contains(code)) return
      const button = linkButton(href)
      code.replaceWith(button)
      button.appendChild(code)
    })
  }
  return () => {
    cancelled = true
  }
}

// Only pass document and media formats to the OS, even with a permissive provider.
const documents = /\.(?:pdf|docx?|xlsx?|pptx?|od[tps]|rtf|txt|md|csv|tsv|json|png|jpe?g|gif|webp|bmp|tiff?|avif|heic|mp[34]|wav|ogg|flac|mov|webm|mkv|zip)$/i

export function workspaceActions(workspace: WorkspaceLinkActions, target: NonNullable<ReturnType<typeof workspaceTarget>>) {
  const path = target.path
  const preview = workspace.previewable?.(path) !== false
  const external = workspace.external && documents.test(path) && workspace.externalAllowed?.(path) !== false
  const open = () => target.selection ? workspace.open(path, target.selection) : workspace.open(path)
  return {
    open: preview ? open : undefined,
    external: external ? () => workspace.external?.(path) : undefined,
    reveal: workspace.reveal ? () => workspace.reveal?.(path) : undefined,
  }
}

export function workspaceLink(target: EventTarget | null, workspace: WorkspaceLinkActions) {
  if (!(target instanceof Element)) return
  const button = target.closest<HTMLButtonElement>("button[data-workspace-href]")
  if (!button) return
  const file = workspaceTarget(workspace.directory, button.dataset.workspaceHref!, workspace.base)
  if (file) return { button, ...file }
}

export function openWorkspaceLink(target: EventTarget | null, workspace: WorkspaceLinkActions) {
  const link = workspaceLink(target, workspace)
  if (link) workspaceActions(workspace, link).open?.()
}
