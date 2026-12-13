import { closeSync, fchmodSync, openSync, writeFileSync } from "node:fs"
import type { ServerReadyData } from "../preload/types"

export function writeSidecarConnection(path: string, connection: ServerReadyData) {
  const fd = openSync(path, "w", 0o600)
  try {
    // Creation mode does not repair permissions on an existing credentials file.
    if (process.platform !== "win32") fchmodSync(fd, 0o600)
    writeFileSync(fd, JSON.stringify(connection, undefined, 2))
  } finally {
    closeSync(fd)
  }
}
