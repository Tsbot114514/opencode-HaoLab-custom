import { createSimpleContext } from "@opencode-ai/ui/context"
import type { AsyncStorage, SyncStorage } from "@solid-primitives/storage"
import type { Accessor } from "solid-js"
import type { DesktopMenuAction } from "../desktop-menu"
import type { ServerConnection } from "./server"

type PickerPaths = string | string[] | null
type OpenDirectoryPickerOptions = { title?: string; multiple?: boolean }
type OpenFilePickerOptions = { title?: string; multiple?: boolean; accept?: string[]; extensions?: string[] }
type SaveFilePickerOptions = { title?: string; defaultPath?: string }
type UpdateInfo = {
  updateAvailable: boolean
  version?: string
  downloaded?: boolean
  failed?: boolean
  error?: string
  releaseName?: string
  releaseDate?: string
  releaseNotes?: string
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
export type UpdateDownloadProgress = {
  percent: number
  bytesPerSecond: number
  transferred: number
  total: number
  downloaded?: boolean
  version?: string
}
type PlatformName = "web" | "desktop"
type DesktopOS = "macos" | "windows" | "linux"

export type FatalRendererErrorLog = {
  error: string
  url: string
  version?: string
  platform: PlatformName
  os?: DesktopOS
}

export type RemoteStatus = {
  cacheKey?: string
  enabled: boolean
  online: boolean
  hasAuthKey: boolean
  autoJoin: boolean
  authUrl?: string
  loginError?: string
  share?: string
  connection?: { host: string; url: string; username: string; password: string }
}

export type Platform = {
  /** Platform discriminator */
  platform: PlatformName

  /** Desktop OS (Tauri only) */
  os?: DesktopOS

  /** App version */
  version?: string

  /** Open a URL in the default browser */
  openLink(url: string): void | Promise<void>

  /** Open a local path in a local app (desktop only) */
  openPath?(path: string, app?: string): Promise<void>

  /** Local desktop only. Pass the workspace root and a relative file path. */
  workspaceFileAction?(input: { directory: string; path: string; action: "open" | "reveal" }): Promise<void>

  /** Prompt to save a new document (up to 16 MiB) and open it. Cancellation is a no-op. */
  openDownloadedFile?(input: { name: string; bytes: Uint8Array }): Promise<void>

  /** Restart the app  */
  restart(): Promise<void>

  /** Navigate back in history */
  back(): void

  /** Navigate forward in history */
  forward(): void

  /** Send a system notification (optional deep link) */
  notify(title: string, description?: string, href?: string): Promise<void>

  /** Open directory picker dialog (native on Tauri, server-backed on web) */
  openDirectoryPickerDialog?(opts?: OpenDirectoryPickerOptions): Promise<PickerPaths>

  /** Open native file picker dialog (Tauri only) */
  openFilePickerDialog?(opts?: OpenFilePickerOptions): Promise<PickerPaths>

  /** Save file picker dialog (Tauri only) */
  saveFilePickerDialog?(opts?: SaveFilePickerOptions): Promise<string | null>

  /** Storage mechanism, defaults to localStorage */
  storage?: (name?: string) => SyncStorage | AsyncStorage

  /** Scoped native transcript cache, independent of drafts and settings storage. */
  transcriptStorage?: { scope: string; storage: AsyncStorage }

  /** Check for a downloadable desktop update */
  checkUpdate?(): Promise<UpdateInfo>

  /** Install the downloaded update using the platform restart flow */
  updateAndRestart?(): Promise<void>

  /** Subscribe to desktop update download progress */
  onUpdateDownloadProgress?(cb: (progress: UpdateDownloadProgress) => void): () => void

  /** Fetch override */
  fetch?: typeof fetch

  /** Get the configured default server URL (platform-specific) */
  getDefaultServer?(): Promise<ServerConnection.Key | null>

  /** Set the default server URL to use on app startup (platform-specific) */
  setDefaultServer?(url: ServerConnection.Key | null): Promise<void> | void

  remoteStatus?(): Promise<RemoteStatus>
  remoteEnable?(): Promise<RemoteStatus>
  remoteSetAuthKey?(authKey: string): Promise<RemoteStatus>
  remoteDisable?(): Promise<RemoteStatus>
  remoteConnect?(share: string): Promise<RemoteStatus>
  remoteDisconnect?(): Promise<RemoteStatus>

  /** Get the configured WSL integration (desktop only) */
  getWslEnabled?(): Promise<boolean>

  /** Set the configured WSL integration (desktop only) */
  setWslEnabled?(config: boolean): Promise<void> | void

  /** Get the preferred display backend (desktop only) */
  getDisplayBackend?(): Promise<DisplayBackend | null> | DisplayBackend | null

  /** Set the preferred display backend (desktop only) */
  setDisplayBackend?(backend: DisplayBackend): Promise<void>

  /** Get HaoLab global data storage location (desktop only) */
  getHaolabDataLocation?(): Promise<HaolabDataLocation>

  /** Copy OpenCode global data to a new HaoLab data directory (desktop only) */
  migrateHaolabData?(selectedDir: string): Promise<HaolabDataMigrationResult>

  /** Pick a local directory and copy OpenCode global data there (desktop only) */
  selectAndMigrateHaolabData?(): Promise<HaolabDataMigrationResult | null>

  /** Pick a local base directory for HaoLab global data (desktop only) */
  selectHaolabDataDirectory?(): Promise<string | null>

  /** Delete the original default global data directory after migration (desktop only) */
  deleteDefaultHaolabData?(): Promise<HaolabDataDeleteResult>

  /** Parse markdown to HTML using native parser (desktop only, returns unprocessed code blocks) */
  parseMarkdown?(markdown: string): Promise<string>

  /** Webview zoom level (desktop only) */
  webviewZoom?: Accessor<number>

  /** Get whether native pinch/Ctrl-scroll zoom gestures are enabled (desktop only) */
  getPinchZoomEnabled?(): Promise<boolean> | boolean

  /** Allow native pinch/Ctrl-scroll zoom gestures (desktop only) */
  setPinchZoomEnabled?(enabled: boolean): Promise<void> | void

  /** Run a desktop-only menu action from the app chrome */
  runDesktopMenuAction?(action: DesktopMenuAction): Promise<void> | void

  /** Check if an editor app exists (desktop only) */
  checkAppExists?(appName: string): Promise<boolean>

  /** Read image from clipboard (desktop only) */
  readClipboardImage?(): Promise<File | null>

  /** Export collected diagnostic logs (desktop only) */
  exportDebugLogs?(): Promise<string>

  /** Record a fatal renderer error in platform logs (desktop only) */
  recordFatalRendererError?(error: FatalRendererErrorLog): Promise<void>
}

export type DisplayBackend = "auto" | "wayland"

export const { use: usePlatform, provider: PlatformProvider } = createSimpleContext({
  name: "Platform",
  init: (props: { value: Platform }) => {
    return props.value
  },
})
