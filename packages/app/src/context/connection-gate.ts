import {
  createComponent,
  createMemo,
  createResource,
  onCleanup,
  Show,
  Suspense,
  type Component,
  type JSX,
  type ParentProps,
} from "solid-js"
import { useServer } from "./server"
import { useCheckServerHealth } from "../utils/server-health"
import { serverDisplayCache, type DisplayCache } from "./global-sync/server-cache"
import { desktopCacheKey, desktopCacheStorage, loadDesktopCache } from "./global-sync/desktop-cache"
import { usePlatform } from "./platform"

export function ConnectionGate(
  props: ParentProps<{
    displayCache?: DisplayCache
    disableHealthCheck?: boolean
    loading: JSX.Element
    error: () => JSX.Element
  }>,
) {
  const server = useServer()
  const check = useCheckServerHealth()
  const identity = createMemo(() => serverDisplayCache(server.key, server.current))
  const [health, actions] = createResource(
    identity,
    async () => props.disableHealthCheck || (!!server.current && (await check(server.current.http)).healthy),
  )
  // A matching snapshot permits display, not authorization or a claim that the server is online.
  const cached = () =>
    props.displayCache === serverDisplayCache(server.key, server.current) &&
    !!(props.displayCache?.projects.length || props.displayCache?.directories.size)
  const retry = setInterval(() => {
    if (!props.disableHealthCheck && !health.loading && health.latest === false) void actions.refetch()
  }, 1000)
  onCleanup(() => clearInterval(retry))
  return createComponent(Suspense, {
    get fallback() {
      return props.loading
    },
    get children() {
      return createComponent(Show<boolean | undefined, () => JSX.Element>, {
        keyed: true,
        get when() {
          return cached() || props.disableHealthCheck || health()
        },
        get fallback() {
          return props.error()
        },
        get children() {
          return props.children
        },
      })
    },
  })
}

export function ServerCache(props: { children: (cache: DisplayCache) => JSX.Element; loading?: JSX.Element }) {
  const server = useServer()
  const platform = usePlatform()
  const snapshot = createMemo(() => server.ready() ? serverDisplayCache(server.key, server.current) : undefined)
  const [cache] = createResource(
    snapshot,
    async (value) => {
      const diskKey = platform.platform === "desktop" ? desktopCacheKey(server.current) : undefined
      if (diskKey) await loadDesktopCache(desktopCacheStorage(platform.storage), value, diskKey)
      return value
    },
  )
  return createComponent(
    Show as Component<{ when: DisplayCache | undefined; keyed: true; children: (cache: DisplayCache) => JSX.Element; fallback?: JSX.Element }>,
    {
      get when() {
        return !cache.loading && cache() === snapshot() ? cache() : undefined
      },
      get fallback() { return props.loading },
      keyed: true,
      children: props.children,
    },
  )
}
