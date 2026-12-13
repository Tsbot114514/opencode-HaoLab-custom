import { Dialog as Kobalte } from "@kobalte/core/dialog"
import { base64Encode } from "@opencode-ai/core/util/encode"
import { Button } from "@opencode-ai/ui/button"
import { Dialog } from "@opencode-ai/ui/dialog"
import { TextField } from "@opencode-ai/ui/text-field"
import { useNavigate } from "@solidjs/router"
import { createEffect, createMemo, For, on, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useGlobalSDK } from "@/context/global-sdk"
import { usePlatform } from "@/context/platform"
import { ServerConnection, serverName, useServer } from "@/context/server"
import {
  compareProjectSnapshots,
  compareProjectTime,
  formatProjectTime,
  inspectProject,
  isAbsoluteProjectPath,
  syncProject,
  transferProject,
  type ProjectPreview,
} from "@/utils/project-backup"

const comparisons = {
  package: "迁移包较新",
  local: "本地较新",
  same: "时间相同（不代表内容相同）",
  mixed: "文件与会话的新旧方向不同，请分别核对",
  unknown: "时间信息不足，无法判断整体新旧",
}

export function ProjectBackup() {
  const sdk = useGlobalSDK()
  const platform = usePlatform()
  const server = useServer()
  const navigate = useNavigate()
  const targets = createMemo(() =>
    server.list.filter(
      (item) => ServerConnection.key(item) !== server.key && item.http.url !== server.current?.http.url,
    ),
  )
  let pending: AbortController | undefined
  onCleanup(() => pending?.abort())
  const [state, setState] = createStore({
    mode: undefined as "backup" | "restore" | "sync" | undefined,
    peer: "",
    progress: "",
    source: "",
    path: "",
    destination: "",
    manager: "",
    confirmed: false,
    restoreMode: "merge" as "merge" | "replace",
    overwrite: false,
    verify: false,
    safetyBackup: false,
    busy: false,
    error: "",
    preview: undefined as ProjectPreview | undefined,
    candidates: [] as string[],
    result: undefined as Awaited<ReturnType<typeof transferProject>> | undefined,
  })
  const target = createMemo(() => targets().find((item) => ServerConnection.key(item) === state.peer))
  const context = createMemo(() => JSON.stringify([server.key, server.current?.http, target()?.http]))
  createEffect(
    on(
      () => JSON.stringify([server.key, server.current?.http]),
      () => {
        pending?.abort()
        setState({
          peer: "",
          source: "",
          path: "",
          destination: "",
          manager: "",
          preview: undefined,
          candidates: [],
          confirmed: false,
          restoreMode: "merge",
          overwrite: false,
          verify: false,
          safetyBackup: false,
          result: undefined,
          error: "服务器已更改，请重新选择路径并读取迁移包。",
        })
      },
      { defer: true },
    ),
  )
  createEffect(
    on(
      () => JSON.stringify(target()?.http),
      () => {
        if (state.mode !== "sync") return
        pending?.abort()
        setState({ destination: "", confirmed: false, result: undefined, error: "" })
      },
      { defer: true },
    ),
  )
  const close = () => {
    if (!state.busy) setState("mode", undefined)
  }
  const open = (mode: "backup" | "restore" | "sync") => {
    if (state.busy) return
    setState({
      mode,
      peer: "",
      progress: "",
      source: server.projects.last() ?? "",
      path: "",
      destination: "",
      manager: "",
      confirmed: false,
      restoreMode: "merge",
      overwrite: false,
      verify: false,
      safetyBackup: false,
      error: "",
      preview: undefined,
      candidates: [],
      result: undefined,
    })
  }
  const change = (field: "source" | "path" | "destination", value: string) => {
    setState(field, value)
    setState({ preview: undefined, confirmed: false, overwrite: false, error: "", result: undefined })
    if (field === "path") setState("candidates", [])
  }
  const validZip = () => isAbsoluteProjectPath(state.path) && /\.zip$/i.test(state.path)
  const canRead = () => validZip() && (!state.destination || isAbsoluteProjectPath(state.destination))
  const destination = () => state.preview?.directory ?? state.destination
  const canApply = () =>
    !state.busy &&
    state.confirmed &&
    (state.mode === "sync"
      ? !!target() && isAbsoluteProjectPath(state.source) && isAbsoluteProjectPath(state.destination)
      : state.mode === "backup"
        ? validZip() && isAbsoluteProjectPath(state.source)
        : validZip() &&
          isAbsoluteProjectPath(destination()) &&
          (state.restoreMode === "merge" || (!!state.preview?.previewToken && state.overwrite)))

  async function pick(field: "source" | "path" | "destination") {
    if (state.busy || !server.isLocal()) return
    const scope = context()
    setState({ busy: true, error: "" })
    try {
      const result =
        field !== "path"
          ? await platform.openDirectoryPickerDialog?.({
              title: field === "source" ? "选择源项目" : "选择目标项目目录",
              multiple: false,
            })
          : state.mode === "backup"
            ? await platform.saveFilePickerDialog?.({ title: "导出项目迁移包", defaultPath: "project-migration.zip" })
            : await platform.openFilePickerDialog?.({
                title: "选择可信的项目迁移包",
                multiple: false,
                extensions: ["zip"],
              })
      const path = Array.isArray(result) ? result[0] : result
      if (scope === context() && path) change(field, path)
    } catch (error) {
      if (scope === context()) setState("error", error instanceof Error ? error.message : String(error))
    } finally {
      setState("busy", false)
    }
  }

  async function readPackage() {
    if (state.busy || !canRead() || !server.current) return
    const scope = context()
    const current = server.current
    setState({ busy: true, error: "", preview: undefined, confirmed: false, overwrite: false, result: undefined })
    try {
      const manager = (await sdk.createClient({}).path.get()).data?.directory
      if (scope !== context()) return
      if (!manager) throw new Error("无法获取管理页面当前目录。")
      const preview = await inspectProject({
        server: current.http,
        fetch: platform.fetch,
        directory: manager,
        path: state.path,
        destination: state.destination || undefined,
      })
      if (scope !== context()) return
      setState({
        preview,
        manager,
        candidates: preview.candidates,
        destination: preview.directory ?? state.destination,
      })
    } catch (error) {
      if (scope === context()) setState("error", error instanceof Error ? error.message : String(error))
    } finally {
      setState("busy", false)
    }
  }

  async function apply() {
    if (!canApply() || !state.mode || !server.current) return
    const scope = context()
    const current = server.current
    setState({ busy: true, error: "", result: undefined })
    try {
      if (state.mode === "sync") {
        const peer = target()
        if (!peer) throw new Error("请重新选择目标服务器。")
        pending = new AbortController()
        const result = await syncProject({
          source: current.http,
          target: peer.http,
          directory: state.source,
          destination: state.destination,
          fetch: platform.fetch,
          signal: pending.signal,
          progress: (message) => setState("progress", message),
        })
        if (scope === context()) setState({ result, confirmed: false })
        return
      }
      const manager =
        state.mode === "restore" && !state.manager
          ? (await sdk.createClient({}).path.get()).data?.directory
          : state.manager
      if (scope !== context()) return
      if (state.mode === "restore" && !manager) throw new Error("无法获取管理页面当前目录。")
      const result =
        state.mode === "backup"
          ? await transferProject({
              server: current.http,
              fetch: platform.fetch,
              mode: "backup",
              directory: state.source,
              path: state.path,
            })
          : await transferProject({
              server: current.http,
              fetch: platform.fetch,
              mode: "restore",
              directory: manager!,
              path: state.path,
              destination: destination(),
              restoreMode: state.restoreMode,
              verify: state.verify,
              safetyBackup: state.safetyBackup,
              previewToken: state.restoreMode === "replace" ? (state.preview?.previewToken ?? undefined) : undefined,
            })
      if (scope === context()) setState({ result, preview: undefined, confirmed: false, overwrite: false })
    } catch (error) {
      if (scope !== context()) return
      // Any failed apply invalidates consent and a replacement token after an uncertain network outcome.
      setState({
        preview: undefined,
        confirmed: false,
        overwrite: false,
        error: `${error instanceof Error ? error.message : String(error)}${state.mode === "restore" && state.restoreMode === "replace" ? " 请重新读取迁移包、核对当前状态并确认后再替换。" : ""}`,
      })
    } finally {
      pending = undefined
      setState({ busy: false, progress: "" })
    }
  }

  return (
    <>
      <section class="rounded-2xl border border-v2-border-border-base bg-v2-background-bg-base p-4 shadow-sm">
        <div class="mb-2 text-12-medium text-v2-text-text-base">项目迁移包</div>
        <p class="text-12-regular leading-5 text-v2-text-text-muted">
          A 设备导出项目，B 设备增量加载。默认保留本地独有及更新的文件和会话，独立于整个应用的数据目录迁移。
        </p>
        <div class="mt-3 grid grid-cols-1 gap-2">
          <Button variant="primary" size="small" disabled={state.busy} onClick={() => open("sync")}>
            同步到其他服务器
          </Button>
          <Button variant="secondary" size="small" disabled={state.busy} onClick={() => open("backup")}>
            导出迁移包
          </Button>
          <Button variant="secondary" size="small" disabled={state.busy} onClick={() => open("restore")}>
            加载迁移包
          </Button>
        </div>
      </section>
      <Kobalte
        open={!!state.mode}
        onOpenChange={(value) => {
          if (!value) close()
        }}
      >
        <Kobalte.Portal>
          <Kobalte.Overlay data-component="dialog-overlay" />
          <Dialog
            title={
              state.mode === "sync"
                ? "同步项目与会话"
                : state.mode === "backup"
                  ? "导出项目迁移包"
                  : "读取并加载项目迁移包"
            }
            fit
            action={
              <Button variant="ghost" size="small" disabled={state.busy} onClick={close}>
                关闭
              </Button>
            }
          >
            <div class="max-h-[70vh] w-[min(calc(100vw-48px),720px)] space-y-4 overflow-y-auto pb-1 text-12-regular leading-5 text-v2-text-text-muted">
              <Show when={state.mode !== "sync"}>
                <p>
                  迁移包可保存到云同步文件夹、共享磁盘，或手动传到另一台设备。请等待同步完成后再读取；此功能不连接云服务商，也不会持续自动同步。
                </p>
                <p class="break-words">
                  {server.isLocal()
                    ? "所有路径均为当前服务器上的绝对路径，可选择文件或手动输入。"
                    : "远程服务器：所有路径均指服务器端绝对路径，不是本机路径；此处不会上传或下载文件。"}
                </p>
              </Show>
              <Show when={state.mode === "sync"}>
                <p class="break-all">
                  源服务器：{server.name}。通过当前客户端中转完整迁移包，仅在目标端增量合并，不会删除源项目或持续同步。
                </p>
                <label class="flex flex-col gap-2">
                  目标服务器
                  <select
                    class="w-full rounded-xl border border-v2-border-border-base bg-v2-background-bg-base p-2"
                    value={state.peer}
                    disabled={state.busy || !!state.result}
                    onChange={(event) => setState("peer", event.currentTarget.value)}
                  >
                    <option value="">请选择已连接的服务器</option>
                    <For each={targets()}>
                      {(item) => <option value={ServerConnection.key(item)}>{serverName(item)}</option>}
                    </For>
                  </select>
                </label>
                <Show when={!targets().length}>
                  <p>请先在远程连接中配对设备，或添加另一台 HTTPS 服务器。</p>
                </Show>
                <p>
                  两端均需新版服务和密码。目标端会校验归档，有原项目时先创建安全备份。仅导入缺少或更新的文件及会话，保留目标端独有或较新的内容。请确认两端磁盘空间充足。
                </p>
              </Show>
              <Show when={!state.result}>
                <Show when={state.mode !== "restore" && server.projects.list().length > 0}>
                  <label class="flex flex-col gap-2">
                    已知项目（当前服务器）
                    <select
                      class="w-full min-w-0 rounded-xl border border-v2-border-border-base bg-v2-background-bg-base p-2"
                      disabled={state.busy}
                      value={state.source}
                      onChange={(event) => change("source", event.currentTarget.value)}
                    >
                      <option value="">选择项目或在下方输入路径</option>
                      <For each={server.projects.list()}>
                        {(project) => <option value={project.worktree}>{project.worktree}</option>}
                      </For>
                    </select>
                  </label>
                </Show>
                <For
                  each={
                    state.mode === "sync"
                      ? (["source", "destination"] as const)
                      : state.mode === "backup"
                        ? (["source", "path"] as const)
                        : (["path", "destination"] as const)
                  }
                >
                  {(field) => (
                    <div class="flex flex-col gap-2">
                      <TextField
                        label={
                          field === "source"
                            ? "源项目目录（服务器端绝对路径）"
                            : field === "destination"
                              ? state.mode === "sync"
                                ? "目标服务器上的项目绝对路径（父目录须存在）"
                                : "目标目录（可选；留空按项目身份自动匹配）"
                              : state.mode === "backup"
                                ? "输出 ZIP 文件（服务器端绝对路径）"
                                : "迁移包 ZIP 文件（服务器端绝对路径）"
                        }
                        value={state[field]}
                        onChange={(value) => change(field, value)}
                        disabled={state.busy}
                      />
                      <Show
                        when={
                          server.isLocal() &&
                          !(state.mode === "sync" && field === "destination") &&
                          (field !== "path"
                            ? platform.openDirectoryPickerDialog
                            : state.mode === "backup"
                              ? platform.saveFilePickerDialog
                              : platform.openFilePickerDialog)
                        }
                      >
                        <Button
                          class="self-end"
                          variant="secondary"
                          size="small"
                          disabled={state.busy}
                          onClick={() => void pick(field)}
                        >
                          选择{field === "path" ? " ZIP 文件" : "文件夹"}
                        </Button>
                      </Show>
                    </div>
                  )}
                </For>
                <Show when={state.mode === "restore"}>
                  <p>
                    默认执行增量合并：导入迁移包中缺少或更新的项目内容，保留本地独有及更新的文件和会话。目标目录已知时可直接加载；留空时先读取迁移包以自动发现目标。
                  </p>
                  <Show when={state.candidates.length > 0}>
                    <label class="flex flex-col gap-2">
                      匹配到的项目目录（选择后可直接增量加载）
                      <select
                        class="w-full min-w-0 rounded-xl border border-v2-border-border-base bg-v2-background-bg-base p-2"
                        value={state.destination}
                        disabled={state.busy}
                        onChange={(event) => change("destination", event.currentTarget.value)}
                      >
                        <option value="">自动匹配 / 请选择目标</option>
                        <For each={state.candidates}>
                          {(directory) => <option value={directory}>{directory}</option>}
                        </For>
                      </select>
                    </label>
                  </Show>
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={state.busy || !canRead()}
                    onClick={() => void readPackage()}
                  >
                    {state.preview ? "重新读取迁移包" : state.destination ? "读取并核对迁移包" : "读取迁移包并发现目标"}
                  </Button>
                  <div class="space-y-3 rounded-2xl border border-v2-border-border-base p-3">
                    <div class="text-12-medium text-v2-text-text-base">加载方式</div>
                    <label class="flex items-start gap-2">
                      <input
                        type="radio"
                        name="project-restore-mode"
                        class="mt-1 shrink-0"
                        checked={state.restoreMode === "merge"}
                        disabled={state.busy}
                        onChange={() => setState({ restoreMode: "merge", overwrite: false })}
                      />
                      <span>增量合并（推荐）：保留本地独有及更新的文件和会话。</span>
                    </label>
                    <label class="flex items-start gap-2 text-danger-base">
                      <input
                        type="radio"
                        name="project-restore-mode"
                        class="mt-1 shrink-0"
                        checked={state.restoreMode === "replace"}
                        disabled={state.busy}
                        onChange={() => setState({ restoreMode: "replace", overwrite: false, confirmed: false })}
                      />
                      <span>完整替换（危险）：删除本地独有内容，以迁移包替换项目文件和全部会话。</span>
                    </label>
                    <label class="flex items-start gap-2">
                      <input
                        type="checkbox"
                        class="mt-1 shrink-0"
                        checked={state.verify}
                        disabled={state.busy}
                        onChange={(event) => setState("verify", event.currentTarget.checked)}
                      />
                      <span>执行完整校验（更慢，会完整验证迁移包内容）</span>
                    </label>
                    <label class="flex items-start gap-2">
                      <input
                        type="checkbox"
                        class="mt-1 shrink-0"
                        checked={state.safetyBackup}
                        disabled={state.busy}
                        onChange={(event) => setState("safetyBackup", event.currentTarget.checked)}
                      />
                      <span>加载前创建本地安全备份（需要额外磁盘空间）</span>
                    </label>
                  </div>
                  <Show when={state.restoreMode === "replace" && !state.preview?.previewToken}>
                    <p class="text-danger-base">完整替换需要先读取迁移包，取得当前目标的最新预览。</p>
                  </Show>
                </Show>
                <Show when={state.preview}>
                  {(preview) => (
                    <div class="space-y-3 rounded-2xl border border-v2-border-border-base bg-v2-background-bg-deep p-3">
                      <div class="break-words text-13-medium text-v2-text-text-base">
                        {preview().package.name} ·{" "}
                        {preview().action === "replace"
                          ? "已有项目（可完整替换）"
                          : preview().action === "merge"
                            ? "增量合并到已有项目"
                            : preview().action === "create"
                              ? "加载为新项目"
                              : "请选择目标目录并重新读取"}
                      </div>
                      <p class="break-all">项目身份：{preview().package.identity}</p>
                      <p>迁移包创建时间：{formatProjectTime(preview().package.createdAt)}（不是项目内容更新时间）</p>
                      <p class="break-all">目标目录：{preview().directory ?? "尚未确定"}</p>
                      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <For each={["package", "local"] as const}>
                          {(side) => (
                            <div class="min-w-0 space-y-2 rounded-xl border border-v2-border-border-base p-3">
                              <div class="text-12-medium text-v2-text-text-base">
                                {side === "package" ? "迁移包快照" : "当前本地项目（服务器端）"}
                              </div>
                              <Show when={preview()[side]} fallback={<p>无本地快照 / 尚未选择目标</p>}>
                                {(snapshot) => (
                                  <>
                                    <p>
                                      {snapshot().files} 个文件 · {snapshot().sessions} 个会话
                                    </p>
                                    <p class="break-words">
                                      文件最新时间：{formatProjectTime(snapshot().filesUpdatedAt)}
                                    </p>
                                    <p class="break-words">
                                      会话最新时间：{formatProjectTime(snapshot().sessionsUpdatedAt)}
                                    </p>
                                  </>
                                )}
                              </Show>
                            </div>
                          )}
                        </For>
                      </div>
                      <Show when={preview().local}>
                        {(local) => (
                          <div>
                            <p>
                              文件：
                              {
                                comparisons[
                                  compareProjectTime(preview().package.filesUpdatedAt, local().filesUpdatedAt)
                                ]
                              }
                            </p>
                            <p>
                              会话：
                              {
                                comparisons[
                                  compareProjectTime(preview().package.sessionsUpdatedAt, local().sessionsUpdatedAt)
                                ]
                              }
                            </p>
                            <p>综合时间比较：{comparisons[compareProjectSnapshots(preview().package, local())]}</p>
                          </div>
                        )}
                      </Show>
                      <p>所有时间以 UTC 显示。不同设备时钟可能有偏差，时间仅供参考，不能据此证明内容一致或安全覆盖。</p>
                      <For each={preview().warnings}>
                        {(warning) => <p class="break-words text-icon-warning-base">警告：{warning}</p>}
                      </For>
                      <Show when={state.restoreMode === "replace"}>
                        <div class="space-y-2 rounded-xl border border-danger-base/30 bg-danger-base/5 p-3">
                          <p class="text-danger-base">
                            替换不是合并：会删除本地独有文件与会话，用迁移包快照替换项目文件和全部项目会话。必须先读取迁移包取得最新预览；如需保留替换前状态，请启用安全备份。
                          </p>
                          <label class="flex items-start gap-2">
                            <input
                              type="checkbox"
                              class="mt-1 shrink-0"
                              checked={state.overwrite}
                              disabled={state.busy}
                              onChange={(event) => setState("overwrite", event.currentTarget.checked)}
                            />
                            <span>
                              我已核对目标与时间，明确同意覆盖项目文件和全部会话，包括删除本地独有的文件及会话。
                            </span>
                          </label>
                        </div>
                      </Show>
                    </div>
                  )}
                </Show>
                <div class="space-y-2 rounded-2xl border border-icon-warning-base/25 bg-icon-warning-base/5 p-3">
                  <p>
                    包含会话、会话本地文件和工作区文件，不包含全局凭据。但
                    .env、会话历史等仍可能含密钥或敏感数据，请只发送到可信服务器。首次导出会在源项目创建身份标记。
                  </p>
                  <p>仅加载可信来源的迁移包，归档可能包含脚本。两端项目目录和应用数据目录可以不同。</p>
                  <p>
                    不包含 Git 历史、依赖与缓存目录、历史撤销快照，以及项目和会话目录以外的附件；不支持符号链接或 Git
                    worktree。恢复后项目配置、会话工具及自定义组装脚本会移入 backup-disabled 目录，请检查后再手动启用。
                  </p>
                  <label class="flex items-start gap-2">
                    <input
                      type="checkbox"
                      class="mt-1 shrink-0"
                      checked={state.confirmed}
                      disabled={state.busy}
                      onChange={(event) => setState("confirmed", event.currentTarget.checked)}
                    />
                    <span>
                      我已停止所有 agent、会话活动和文件编辑，并了解敏感数据与可信归档风险。操作期间不会恢复编辑。
                    </span>
                  </label>
                </div>
                <p>请输入完整服务器端绝对路径。修改路径、切换服务器或重新读取后，必须重新确认。</p>
              </Show>
              <Show when={state.busy}>
                <p role="status">{state.progress || "处理中，请勿关闭、切换服务器或编辑项目..."}</p>
              </Show>
              <Show when={state.error}>
                <p role="alert" class="break-words text-danger-base">
                  {state.error}
                </p>
              </Show>
              <Show when={state.result}>
                {(result) => (
                  <div
                    role="status"
                    class="space-y-2 rounded-xl border border-v2-border-border-base p-3 text-v2-text-text-base"
                  >
                    <p>
                      {state.mode === "backup" ? "迁移包已导出" : "项目已加载"}：{result().sessions} 个会话，
                      {result().files} 个文件。
                    </p>
                    <p class="break-all">目标路径：{result().target}</p>
                    <Show when={result().safetyPath}>
                      <p class="break-all">操作前的安全迁移包（已保留）：{result().safetyPath}</p>
                    </Show>
                    <For each={result().warnings}>
                      {(warning) => <p class="break-words text-icon-warning-base">警告：{warning}</p>}
                    </For>
                    <Show when={state.mode !== "backup" && (result().skippedSessions > 0 || result().skippedFiles > 0)}>
                      <p>
                        增量合并保留并跳过：{result().skippedSessions} 个会话，{result().skippedFiles} 个文件。
                      </p>
                    </Show>
                    <Show when={state.mode === "restore"}>
                      <Button
                        variant="secondary"
                        size="small"
                        disabled={state.busy}
                        onClick={() => {
                          const directory = result().target
                          server.projects.open(directory)
                          server.projects.touch(directory)
                          close()
                          navigate(`/${base64Encode(directory)}/session`)
                        }}
                      >
                        打开项目
                      </Button>
                    </Show>
                  </div>
                )}
              </Show>
              <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button variant="ghost" size="small" disabled={state.busy} onClick={close}>
                  {state.result ? "完成" : "取消"}
                </Button>
                <Show when={!state.result}>
                  <Button variant="primary" size="small" disabled={!canApply()} onClick={() => void apply()}>
                    {state.mode === "sync"
                      ? "确认同步项目与会话"
                      : state.mode === "backup"
                        ? "导出迁移包"
                        : state.restoreMode === "replace"
                          ? "确认替换文件与全部会话"
                          : "增量加载迁移包"}
                  </Button>
                </Show>
              </div>
            </div>
          </Dialog>
        </Kobalte.Portal>
      </Kobalte>
    </>
  )
}
