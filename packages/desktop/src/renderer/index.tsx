// @refresh reload
import { webLink } from "@opencode-ai/ui/markdown-link"

import {
  ACCEPTED_FILE_EXTENSIONS,
  ACCEPTED_FILE_TYPES,
  AppBaseProviders,
  AppInterface,
  checkServerHealth,
  handleNotificationClick,
  loadLocaleDict,
  normalizeLocale,
  type Locale,
  type Platform,
  PlatformProvider,
  ServerConnection,
  useCommand,
} from "@opencode-ai/app"
import * as Sentry from "@sentry/solid"
import type { AsyncStorage } from "@solid-primitives/storage"
import { MemoryRouter, createMemoryHistory } from "@solidjs/router"
import { createEffect, createResource, onCleanup, onMount, Show } from "solid-js"
import { render } from "solid-js/web"
import pkg from "../../package.json"
import { initI18n, t } from "./i18n"
import { resetZoom, setPinchZoomEnabled, webviewZoom, zoomIn, zoomOut } from "./webview-zoom"
import "./styles.css"
import { useTheme } from "@opencode-ai/ui/theme"
import { responseRoute } from "../response-route"

const root = document.getElementById("root")
const haolabBranding = import.meta.env.OPENCODE_BRANDING === "haolab"
const routerHistory = createMemoryHistory()
if (haolabBranding) {
  const startupPage = await window.api.storeGet("opencode.global.dat", "haolab.startupPage").catch(() => null)
  routerHistory.set({ value: startupPage === "classic" ? "/classic-manager" : "/manager", replace: true })
}

if (import.meta.env.DEV && !(root instanceof HTMLElement)) {
  throw new Error(t("error.dev.rootNotFound"))
}

if (import.meta.env.VITE_SENTRY_DSN) {
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT ?? import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE ?? `desktop@${pkg.version}`,
    initialScope: {
      tags: {
        platform: "desktop",
      },
    },
    integrations: (integrations) => {
      return integrations.filter(
        (i) =>
          i.name !== "Breadcrumbs" &&
          !(
            import.meta.env.OPENCODE_CHANNEL === "prod" &&
            (i.name === "GlobalHandlers" || i.name === "BrowserApiErrors")
          ),
      )
    },
  })
}

void initI18n()

const deepLinkEvent = "opencode:deep-link"

const emitDeepLinks = (urls: string[]) => {
  if (urls.length === 0) return
  window.__OPENCODE__ ??= {}
  const pending = window.__OPENCODE__.deepLinks ?? []
  window.__OPENCODE__.deepLinks = [...pending, ...urls]
  window.dispatchEvent(new CustomEvent(deepLinkEvent, { detail: { urls } }))
}

const listenForDeepLinks = () => {
  void window.api.consumeInitialDeepLinks().then((urls) => emitDeepLinks(urls))
  return window.api.onDeepLink((urls) => emitDeepLinks(urls))
}

const createPlatform = (
  onRemoteChange: (status: Awaited<ReturnType<typeof window.api.remoteStatus>>) => void,
): Platform => {
  const os = (() => {
    const ua = navigator.userAgent
    if (ua.includes("Mac")) return "macos"
    if (ua.includes("Windows")) return "windows"
    if (ua.includes("Linux")) return "linux"
    return undefined
  })()

  const isWslEnabled = async () => {
    if (os !== "windows") return false
    return window.api
      .getWslConfig()
      .then((config) => config.enabled)
      .catch(() => false)
  }

  const wslHome = async () => {
    if (!(await isWslEnabled())) return undefined
    return window.api.wslPath("~", "windows").catch(() => undefined)
  }

  const handleWslPicker = async <T extends string | string[]>(result: T | null): Promise<T | null> => {
    if (!result || !(await isWslEnabled())) return result
    if (Array.isArray(result)) {
      return Promise.all(result.map((path) => window.api.wslPath(path, "linux").catch(() => path))) as any
    }
    return window.api.wslPath(result, "linux").catch(() => result) as any
  }

  const runDesktopMenuAction: Platform["runDesktopMenuAction"] = (action) => {
    switch (action) {
      case "view.resetZoom":
        resetZoom()
        return
      case "view.zoomIn":
        zoomIn()
        return
      case "view.zoomOut":
        zoomOut()
        return
    }

    return window.api.runDesktopMenuAction(action)
  }

  const storage = (() => {
    const cache = new Map<string, AsyncStorage>()

    const createStorage = (name: string) => {
      const api: AsyncStorage = {
        getItem: (key: string) => window.api.storeGet(name, key),
        ...(name === "opencode.transcripts.dat" ? { transcriptMutate: window.api.transcriptMutate, transcriptAcquire: window.api.transcriptAcquire, transcriptOpen: window.api.transcriptOpen, transcriptReadPage: window.api.transcriptReadPage } : {}),
        setItem: (key: string, value: string) => window.api.storeSet(name, key, value),
        removeItem: (key: string) => window.api.storeDelete(name, key),
        clear: () => window.api.storeClear(name),
        key: async (index: number) => (await window.api.storeKeys(name))[index],
        getLength: () => window.api.storeLength(name),
        get length() {
          return api.getLength()
        },
      }
      return api
    }

    return (name = "default.dat") => {
      const cached = cache.get(name)
      if (cached) return cached
      const api = createStorage(name)
      cache.set(name, api)
      return api
    }
  })()

  const updateRemote = async (request: Promise<Awaited<ReturnType<typeof window.api.remoteStatus>>>) => {
    const status = await request
    onRemoteChange(status)
    return status
  }

  return {
    platform: "desktop",
    os,
    version: pkg.version,

    async openDirectoryPickerDialog(opts) {
      const defaultPath = await wslHome()
      const result = await window.api.openDirectoryPicker({
        multiple: opts?.multiple ?? false,
        title: opts?.title ?? t("desktop.dialog.chooseFolder"),
        defaultPath,
      })
      return await handleWslPicker(result)
    },

    async openFilePickerDialog(opts) {
      const result = await window.api.openFilePicker({
        multiple: opts?.multiple ?? false,
        title: opts?.title ?? t("desktop.dialog.chooseFile"),
        accept: opts?.accept ?? ACCEPTED_FILE_TYPES,
        extensions: opts?.extensions ?? ACCEPTED_FILE_EXTENSIONS,
      })
      return handleWslPicker(result)
    },

    async saveFilePickerDialog(opts) {
      const result = await window.api.saveFilePicker({
        title: opts?.title ?? t("desktop.dialog.saveFile"),
        defaultPath: opts?.defaultPath,
      })
      return handleWslPicker(result)
    },

    openLink(url: string) {
      return window.api.openLink(url)
    },
    workspaceFileAction: (input) => window.api.workspaceFileAction(input),
    openDownloadedFile: (input) => window.api.openDownloadedFile(input),
    async openPath(path: string, app?: string) {
      if (os === "windows") {
        const resolvedApp = app ? await window.api.resolveAppPath(app).catch(() => null) : null
        const resolvedPath = await (async () => {
          if (await isWslEnabled()) {
            const converted = await window.api.wslPath(path, "windows").catch(() => null)
            if (converted) return converted
          }
          return path
        })()
        return window.api.openPath(resolvedPath, resolvedApp ?? undefined)
      }
      return window.api.openPath(path, app)
    },

    back() {
      window.history.back()
    },

    forward() {
      window.history.forward()
    },

    storage,

    checkUpdate: async () => {
      const config = await window.api.getWindowConfig().catch(() => ({ updaterEnabled: false }))
      if (!config.updaterEnabled) return { updateAvailable: false }
      return window.api.checkUpdate()
    },

    updateAndRestart: async () => {
      const config = await window.api.getWindowConfig().catch(() => ({ updaterEnabled: false }))
      if (!config.updaterEnabled) return
      await window.api.installUpdate()
    },

    onUpdateDownloadProgress: (cb) => window.api.onUpdateDownloadProgress(cb),

    exportDebugLogs: () => window.api.exportDebugLogs(),

    recordFatalRendererError: (error) => window.api.recordFatalRendererError(error),

    restart: async () => {
      await window.api.killSidecar().catch(() => undefined)
      window.api.relaunch()
    },

    notify: async (title, description, href) => {
      const focused = await window.api.getWindowFocused().catch(() => document.hasFocus())
      if (focused) return

      const notification = new Notification(title, {
        body: description ?? "",
        icon: "https://opencode.ai/favicon-96x96-v3.png",
      })
      notification.onclick = () => {
        void window.api.showWindow()
        void window.api.setWindowFocus()
        handleNotificationClick(href)
        notification.close()
      }
    },

    fetch: (input, init) => {
      if (input instanceof Request) return fetch(input)
      return fetch(input, init)
    },

    getWslEnabled: () => isWslEnabled(),

    setWslEnabled: async (enabled) => {
      await window.api.setWslConfig({ enabled })
    },

    getDefaultServer: async () => {
      const url = await window.api.getDefaultServerUrl().catch(() => null)
      if (!url) return null
      return ServerConnection.Key.make(url)
    },

    setDefaultServer: async (url: string | null) => {
      await window.api.setDefaultServerUrl(url)
    },

    remoteStatus: () => updateRemote(window.api.remoteStatus()),
    remoteEnable: () => updateRemote(window.api.remoteEnable()),
    remoteSetAuthKey: (authKey) => updateRemote(window.api.remoteSetAuthKey(authKey)),
    remoteDisable: () => updateRemote(window.api.remoteDisable()),
    remoteConnect: (share) => updateRemote(window.api.remoteConnect(share)),
    remoteDisconnect: () => updateRemote(window.api.remoteDisconnect()),

    getDisplayBackend: async () => {
      return window.api.getDisplayBackend().catch(() => null)
    },

    setDisplayBackend: async (backend) => {
      await window.api.setDisplayBackend(backend)
    },

    getHaolabDataLocation: () => window.api.getHaolabDataLocation(),

    migrateHaolabData: (selectedDir) => window.api.migrateHaolabData(selectedDir),

    selectAndMigrateHaolabData: async () => {
      const result = await window.api.openDirectoryPicker({
        multiple: false,
        title: "选择 HaoLab Code 数据存储位置",
      })
      if (!result || Array.isArray(result)) return null
      return window.api.migrateHaolabData(result)
    },

    selectHaolabDataDirectory: async () => {
      const result = await window.api.openDirectoryPicker({
        multiple: false,
        title: "选择 HaoLab Code 数据存储位置",
      })
      if (!result || Array.isArray(result)) return null
      return result
    },

    deleteDefaultHaolabData: () => window.api.deleteDefaultHaolabData(),

    parseMarkdown: (markdown: string) => window.api.parseMarkdownCommand(markdown),

    webviewZoom,

    getPinchZoomEnabled: () => window.api.getPinchZoomEnabled(),

    setPinchZoomEnabled,

    runDesktopMenuAction,

    checkAppExists: async (appName: string) => {
      return window.api.checkAppExists(appName)
    },

    async readClipboardImage() {
      const image = await window.api.readClipboardImage().catch(() => null)
      if (!image) return null
      const blob = new Blob([image.buffer], { type: "image/png" })
      return new File([blob], `pasted-image-${Date.now()}.png`, {
        type: "image/png",
      })
    },
  }
}

let menuTrigger = null as null | ((id: string) => void)
window.api.onMenuCommand((id) => {
  menuTrigger?.(id)
})
listenForDeepLinks()

render(() => {
  const initialRemote = window.api.remoteStatus().catch(() => null)
  const [remote, { mutate: mutateRemote }] = createResource(() => initialRemote)
  const platform = createPlatform(mutateRemote)
  const [windowConfig] = createResource(() => window.api.getWindowConfig().catch(() => ({ updaterEnabled: false })))
  const loadLocale = async () => {
    const current = await platform.storage?.("opencode.global.dat").getItem("language")
    const legacy = current ? undefined : await platform.storage?.().getItem("language.v1")
    const raw = current ?? legacy
    if (!raw) return
    const locale = raw.match(/"locale"\s*:\s*"([^"]+)"/)?.[1]
    if (!locale) return
    const next = normalizeLocale(locale)
    if (next !== "en") await loadLocaleDict(next)
    return next satisfies Locale
  }

  const [windowCount] = createResource(() => window.api.getWindowCount())

  // Fetch sidecar credentials (available immediately, before health check)
  const [sidecar] = createResource(() => window.api.awaitInitialization(() => undefined))

  const [defaultServer] = createResource(() =>
    platform.getDefaultServer?.().then(async (url) => {
      if (url?.startsWith("tunnel:")) {
        // A listening local bridge does not guarantee that the peer is reachable.
        const connection = (await initialRemote)?.connection
        if (!connection || url !== `tunnel:${connection.host}`) return ServerConnection.Key.make("sidecar")
        const health = await checkServerHealth(connection, globalThis.fetch, { timeoutMs: 3000 })
        if (!health.healthy) return ServerConnection.Key.make("sidecar")
      }
      if (url) return ServerConnection.Key.make(url)
    }),
  )
  const [locale] = createResource(loadLocale)

  const servers = () => {
    const data = sidecar()
    if (!data) return []
    const server: ServerConnection.Sidecar = {
      displayName: "Local Server",
      type: "sidecar",
      variant: "base",
      http: {
        url: data.url,
        username: data.username ?? undefined,
        password: data.password ?? undefined,
      },
    }
    const status = remote.state === "pending" ? undefined : remote.latest
    const connection = status?.connection
    if (!connection) return [server]
    return [
      server,
      {
        type: "tunnel",
        host: connection.host,
        cacheKey: status?.cacheKey,
        displayName: connection.host,
        http: { url: connection.url, username: connection.username, password: connection.password },
      } satisfies ServerConnection.Tunnel,
    ]
  }

  const startupServer = () => {
    const preferred = defaultServer.latest
    if (preferred?.startsWith("tunnel:") && preferred !== `tunnel:${remote.latest?.connection?.host}`)
      return ServerConnection.Key.make("sidecar")
    return preferred ?? ServerConnection.Key.make("sidecar")
  }

  function handleClick(e: MouseEvent) {
    const link = e.target instanceof Element && e.target.closest("a.external-link")
    if (!link || e.defaultPrevented) return
    e.preventDefault()
    const href = link.getAttribute("href")
    if (href && webLink(href)) void Promise.resolve(platform.openLink(href)).catch(() => undefined)
  }

  function Inner() {
    const cmd = useCommand()
    menuTrigger = (id) => cmd.trigger(id)

    const theme = useTheme()

    createEffect(() => {
      theme.themeId()
      theme.mode()
      const bg = getComputedStyle(document.documentElement).getPropertyValue("--background-base").trim()
      if (bg) {
        void window.api.setBackgroundColor(bg)
      }
    })

    return null
  }

  onMount(() => {
    document.addEventListener("click", handleClick)
    // Never forward raw URLs, query strings, or response bodies to diagnostic logs.
    const memory = () => {
      const heap = (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory
      if (heap) console.info(`[haolab-memory] heap ${heap.usedJSHeapSize} ${heap.jsHeapSizeLimit}`)
    }
    const timer = window.setInterval(memory, 30_000)
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
        if (entry.decodedBodySize < 2 * 1024 * 1024) continue
        const route = responseRoute(entry.name)
        console.info(`[haolab-memory] ${route} ${entry.decodedBodySize} ${entry.encodedBodySize}`)
        memory()
      }
    })
    observer.observe({ type: "resource", buffered: true })
    onCleanup(() => {
      observer.disconnect()
      window.clearInterval(timer)
      document.removeEventListener("click", handleClick)
    })
  })

  return (
    <PlatformProvider value={platform}>
      <AppBaseProviders locale={locale.latest}>
        <Show
          when={
            !defaultServer.loading &&
            !sidecar.loading &&
            (!defaultServer.latest?.startsWith("tunnel:") || remote.state !== "pending") &&
            !windowConfig.loading &&
            !windowCount.loading &&
            !locale.loading
          }
        >
          {(_) => {
            return (
              <AppInterface
                defaultServer={startupServer()}
                servers={servers()}
                router={(props) => <MemoryRouter {...props} history={routerHistory} />}
              >
                <Inner />
              </AppInterface>
            )
          }}
        </Show>
      </AppBaseProviders>
    </PlatformProvider>
  )
}, root!)
