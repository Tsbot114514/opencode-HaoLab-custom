import type { WorkspaceLinkActions } from "@opencode-ai/ui/context/workspace-link"
import { showToast } from "@opencode-ai/ui/toast"
import { usePlatform } from "@/context/platform"
import { useServer } from "@/context/server"
import { useGlobalSDK } from "@/context/global-sdk"
import { fileTransfer } from "@/utils/file-transfer"

export function createWorkspaceActions(input: Pick<WorkspaceLinkActions, "directory" | "open" | "reveal">): WorkspaceLinkActions {
  const server = useServer()
  const platform = usePlatform()
  const sdk = useGlobalSDK()
  const pending = new Map<string, Promise<Set<string>>>()
  const local = () => server.current?.type === "sidecar" && server.current.variant === "base"
  const fail = (error: unknown) => showToast({ title: "文件操作失败", description: String(error), variant: "error" })

  async function action(path: string, action: "open" | "reveal") {
    const current = server.current
    const directory = input.directory
    if (!current || !directory) return
    if (local()) return platform.workspaceFileAction?.({ directory, path, action })
    if (server.isLocal()) return
    if (action === "reveal") return input.reveal?.(path)
    const blob = await fileTransfer(current.http, directory, platform.fetch).download(path)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    if (server.current !== current || directory !== input.directory) return
    await platform.openDownloadedFile?.({ name: path.split("/").at(-1)!, bytes })
  }

  return {
    get directory() { return input.directory },
    get remote() { return !server.isLocal() },
    open: input.open,
    previewable: (path) => !/\.(?:exe|msi|dll|lnk|zip|rar|7z|tar|gz|docx?|xlsx?|odt|ods|odp)$/i.test(path),
    externalAllowed: (path) => /\.(?:pdf|docx|xlsx|pptx|txt|md|png|jpe?g|webp|gif)$/i.test(path),
    get external() {
      if (local() ? !platform.workspaceFileAction : server.isLocal() || !platform.openDownloadedFile) return
      return (path: string) => void action(path, "open").catch(fail)
    },
    get reveal() {
      if (local() ? !platform.workspaceFileAction : server.isLocal() || !input.reveal) return
      return (path: string) => void action(path, "reveal").catch(fail)
    },
    async exists(path) {
      const directory = input.directory
      const current = server.current
      if (!directory || !current) return false
      const folder = path.slice(0, Math.max(0, path.lastIndexOf("/"))) || "."
      const key = JSON.stringify([server.key, directory, folder])
      const listing = pending.get(key) ?? sdk.client.file.list({ directory, path: folder })
        .then(({ data }) => new Set(data?.filter((node) => node.type === "file").map((node) => node.path.replaceAll("\\", "/"))))
        .finally(() => pending.delete(key))
      pending.set(key, listing)
      const files = await listing
      return current === server.current && directory === input.directory && files.has(path)
    },
  }
}
