import type ParcelWatcher from "@parcel/watcher"
import isGlob from "is-glob"
import micromatch from "micromatch"
import { win32 as path } from "path"

export function subscribeWindows(
  watcher: Pick<typeof ParcelWatcher, "subscribe">,
  directory: string,
  callback: ParcelWatcher.SubscribeCallback,
  options: ParcelWatcher.Options = {},
) {
  const root = path.resolve(directory)
  const ignore: string[] = []
  const globs: RegExp[] = []
  for (const value of options.ignore ?? []) {
    if (isGlob(value)) {
      globs.push(micromatch.makeRe(value, { dot: true, lookbehinds: false }))
    } else {
      ignore.push(value)
    }
  }

  // Native Windows ignoreGlobs can crash on long UTF-8 paths. Keep only literal ignores native.
  return watcher.subscribe(
    root,
    (error, events) => {
      if (error) return callback(error, [])
      const filtered = events.filter((event) => {
        let relative = path.relative(root, event.path).replaceAll("\\", "/")
        // Native directory exclusion also suppresses every descendant, including deleted paths.
        while (relative) {
          if (globs.some((glob) => glob.test(relative))) return false
          const slash = relative.lastIndexOf("/")
          if (slash === -1) break
          relative = relative.slice(0, slash)
        }
        return true
      })
      if (filtered.length) return callback(null, filtered)
    },
    { ...options, ignore },
  )
}
