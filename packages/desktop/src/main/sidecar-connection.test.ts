import { afterEach, describe, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { writeSidecarConnection } from "./sidecar-connection"

const directories: string[] = []
const connection = { url: "http://127.0.0.1:1234", username: "opencode", password: "test-password" }

afterEach(() => {
  directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true }))
})

function connectionPath() {
  const directory = mkdtempSync(join(tmpdir(), "opencode-sidecar-connection-"))
  directories.push(directory)
  return join(directory, "sidecar.json")
}

describe("sidecar connection credentials", () => {
  test("writes the connection JSON", () => {
    const path = connectionPath()
    writeSidecarConnection(path, connection)
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(connection)
  })

  test("replaces existing contents without retaining trailing credentials", () => {
    const path = connectionPath()
    writeFileSync(path, "old-secret".repeat(100))
    writeSidecarConnection(path, connection)
    expect(readFileSync(path, "utf8")).toBe(JSON.stringify(connection, undefined, 2))
  })

  test.skipIf(process.platform === "win32")("creates owner-only credentials on POSIX", () => {
    const path = connectionPath()
    writeSidecarConnection(path, connection)
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  test.skipIf(process.platform === "win32")("repairs existing permissive credentials on POSIX", () => {
    const path = connectionPath()
    writeFileSync(path, "old-secret")
    chmodSync(path, 0o666)
    writeSidecarConnection(path, connection)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(connection)
  })
})
