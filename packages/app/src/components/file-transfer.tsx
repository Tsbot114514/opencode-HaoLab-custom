import { useFile } from "@/context/file"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { useServer } from "@/context/server"
import { fileTransfer } from "@/utils/file-transfer"
import { Icon } from "@opencode-ai/ui/icon"
import { showToast } from "@opencode-ai/ui/toast"
import { createSignal } from "solid-js"

export function FileTransfer(props: { path: string; name?: string; level: number; showLabel?: boolean }) {
  const server = useServer()
  const language = useLanguage()
  const chinese = () => language.locale().startsWith("zh")
  const sdk = useSDK()
  const platform = usePlatform()
  const file = useFile()
  const [busy, setBusy] = createSignal(false)
  const label = () => {
    if (props.name) return chinese() ? `下载 ${props.name}` : `Download ${props.name}`
    return chinese()
      ? `上传到${props.path || "项目根目录"}（每个文件限 16 MiB）`
      : `Upload to ${props.path || "project root"} (16 MiB per file)`
  }

  function start() {
    const current = server.current
    if (!current || server.isLocal() || busy()) return
    const directory = sdk.directory
    const path = props.path
    const name = props.name
    const transfer = fileTransfer(current.http, directory, platform.fetch)
    const active = () => current === server.current && directory === sdk.directory && !server.isLocal()
    async function run(files: File[]) {
      if (!active() || busy()) return
      setBusy(true)
      let item = name
      let uploaded = 0
      try {
        if (name) {
          const blob = await transfer.download(path)
          if (!active()) return
          const link = document.createElement("a")
          link.href = URL.createObjectURL(blob)
          link.download = name
          link.click()
          setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
          return
        }
        for (const local of files) {
          if (!active()) return
          item = local.name
          await transfer.upload(path, local)
          uploaded++
        }
      } catch (error) {
        showToast({
          variant: "error",
          title: `${name ? "Download" : "Upload"} failed: ${item}`,
          description: String(error),
        })
      } finally {
        setBusy(false)
        if (uploaded && active()) void file.tree.refresh(path)
      }
    }
    if (name) return void run([])
    const input = document.createElement("input")
    input.type = "file"
    input.multiple = true
    input.onchange = () => void run(Array.from(input.files ?? []))
    input.click()
  }

  return (
    <button
      type="button"
      title={label()}
      aria-label={label()}
      disabled={busy()}
      onClick={start}
      class="flex shrink-0 h-6 items-center gap-1 rounded-md px-1.5 text-12-medium text-text-weak hover:bg-surface-raised-base-hover disabled:opacity-50"
      style={{ "margin-left": props.name ? undefined : `${props.level * 12}px` }}
    >
      <Icon name={props.name ? "download" : "cloud-upload"} size="small" />
      {props.name
        ? props.showLabel && label()
        : chinese()
          ? busy()
            ? "正在上传…"
            : "上传文件"
          : busy()
            ? "Uploading..."
            : "Upload files"}
    </button>
  )
}
