// Only fixed route names may reach the memory log, never a directory, session ID or query string.
export function responseRoute(value: string) {
  const path = URL.parse(value)?.pathname
  if (!path) return "other"
  if (["/vcs/diff", "/file/content", "/file/status", "/session", "/project", "/provider"].includes(path)) return path
  return path.match(/^\/session\/[^/]+\/(message|diff|transcript\/(?:snapshot|changes))$/)?.[1] ?? "other"
}
