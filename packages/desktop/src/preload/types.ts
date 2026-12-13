import type { DesktopMenuAction } from "@opencode-ai/app/desktop-menu"
import type { TranscriptMutation, TranscriptEntry } from "../../../app/src/context/global-sync/transcript-cache"

export type InitStep = { phase: "server_waiting" } | { phase: "sqlite_waiting" } | { phase: "done" }

export type ServerReadyData = {
  url: string
  username: string | null
  password: string | null
}

export type RemoteStatus = {
  enabled: boolean
  online: boolean
  hasAuthKey: boolean
  autoJoin: boolean
  authUrl?: string
  loginError?: string
  share?: string
  cacheKey?: string
  connection?: { host: string; url: string; username: string; password: string }
}

export type SqliteMigrationProgress = { type: "InProgress"; value: number } | { type: "Done" }

export type WslConfig = { enabled: boolean }

export type LinuxDisplayBackend = "wayland" | "auto"
export type TitlebarTheme = {
  mode: "light" | "dark"
}
export type WindowConfig = {
  updaterEnabled: boolean
}
export type UpdateDownloadProgress = {
  percent: number
  bytesPerSecond: number
  transferred: number
  total: number
  downloaded?: boolean
  version?: string
}

export type FatalRendererError = {
  error: string
  url: string
  version?: string
  platform: string
  os?: string
}

export type HaolabDataLocation = {
  bootstrapPath: string
  configured: boolean
  xdgDataHome: string
  activePath: string
  defaultPath: string
}

export type HaolabDataMigrationResult = HaolabDataLocation & {
  copiedFrom: string
  copiedTo: string
  restartRequired: true
}

export type HaolabDataDeleteResult = HaolabDataLocation & {
  deletedPath: string
}

export type WorkspaceFileAction = { directory: string; path: string; action: "open" | "reveal" }
export type DownloadedFile = { name: string; bytes: Uint8Array }

export type ElectronAPI = {
  killSidecar: () => Promise<void>
  installCli: () => Promise<string>
  awaitInitialization: (onStep: (step: InitStep) => void) => Promise<ServerReadyData>
  getWindowConfig: () => Promise<WindowConfig>
  consumeInitialDeepLinks: () => Promise<string[]>
  getDefaultServerUrl: () => Promise<string | null>
  setDefaultServerUrl: (url: string | null) => Promise<void>
  remoteStatus: () => Promise<RemoteStatus>
  remoteEnable: () => Promise<RemoteStatus>
  remoteSetAuthKey: (authKey: string) => Promise<RemoteStatus>
  remoteDisable: () => Promise<RemoteStatus>
  remoteConnect: (share: string) => Promise<RemoteStatus>
  remoteDisconnect: () => Promise<RemoteStatus>
  getWslConfig: () => Promise<WslConfig>
  setWslConfig: (config: WslConfig) => Promise<void>
  getDisplayBackend: () => Promise<LinuxDisplayBackend | null>
  setDisplayBackend: (backend: LinuxDisplayBackend | null) => Promise<void>
  getHaolabDataLocation: () => Promise<HaolabDataLocation>
  migrateHaolabData: (selectedDir: string) => Promise<HaolabDataMigrationResult>
  deleteDefaultHaolabData: () => Promise<HaolabDataDeleteResult>
  parseMarkdownCommand: (markdown: string) => Promise<string>
  checkAppExists: (appName: string) => Promise<boolean>
  wslPath: (path: string, mode: "windows" | "linux" | null) => Promise<string>
  resolveAppPath: (appName: string) => Promise<string | null>
  storeGet: (name: string, key: string) => Promise<string | null>
  storeSet: (name: string, key: string, value: string) => Promise<void>
  storeDelete: (name: string, key: string) => Promise<void>
  storeClear: (name: string) => Promise<void>
  storeKeys: (name: string) => Promise<string[]>
  storeLength: (name: string) => Promise<number>
  transcriptMutate: (scope: string, owner: string, operations: TranscriptMutation[]) => Promise<void>
  transcriptOpen: (scope: string) => Promise<{ owner: string } | undefined>
  transcriptReadPage: (scope: string, owner: string, directory: string, sessionID: string, before?: string) => Promise<TranscriptEntry | undefined>
  transcriptAcquire: (scope: string, owner: string, directory: string, sessionID: string) => Promise<{ token: string; revalidate: boolean; epoch?: number } | undefined>

  getWindowCount: () => Promise<number>
  onSqliteMigrationProgress: (cb: (progress: SqliteMigrationProgress) => void) => () => void
  onMenuCommand: (cb: (id: string) => void) => () => void
  onDeepLink: (cb: (urls: string[]) => void) => () => void

  openDirectoryPicker: (opts?: {
    multiple?: boolean
    title?: string
    defaultPath?: string
  }) => Promise<string | string[] | null>
  openFilePicker: (opts?: {
    multiple?: boolean
    title?: string
    defaultPath?: string
    accept?: string[]
    extensions?: string[]
  }) => Promise<string | string[] | null>
  saveFilePicker: (opts?: { title?: string; defaultPath?: string }) => Promise<string | null>
  openLink: (url: string) => Promise<void>
  openPath: (path: string, app?: string) => Promise<void>
  workspaceFileAction: (input: WorkspaceFileAction) => Promise<void>
  openDownloadedFile: (input: DownloadedFile) => Promise<void>
  readClipboardImage: () => Promise<{ buffer: ArrayBuffer; width: number; height: number } | null>
  showNotification: (title: string, body?: string) => void
  getWindowFocused: () => Promise<boolean>
  setWindowFocus: () => Promise<void>
  showWindow: () => Promise<void>
  relaunch: () => void
  getZoomFactor: () => Promise<number>
  setZoomFactor: (factor: number) => Promise<void>
  getPinchZoomEnabled: () => Promise<boolean>
  setPinchZoomEnabled: (enabled: boolean) => Promise<void>
  onPinchZoomEnabledChanged: (cb: (enabled: boolean) => void) => () => void
  onZoomFactorChanged: (cb: (factor: number) => void) => () => void
  setTitlebar: (theme: TitlebarTheme) => Promise<void>
  runDesktopMenuAction: (action: DesktopMenuAction) => Promise<void>
  loadingWindowComplete: () => void
  runUpdater: (alertOnFail: boolean) => Promise<void>
  checkUpdate: () => Promise<{
    updateAvailable: boolean
    version?: string
    downloaded?: boolean
    failed?: boolean
    error?: string
    releaseName?: string
    releaseDate?: string
    releaseNotes?: string
  }>
  installUpdate: () => Promise<void>
  onUpdateDownloadProgress: (cb: (progress: UpdateDownloadProgress) => void) => () => void
  setBackgroundColor: (color: string) => Promise<void>
  exportDebugLogs: () => Promise<string>
  recordFatalRendererError: (error: FatalRendererError) => Promise<void>
}
