import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { createAppEnv, sidecarPaths } from "./state-paths"

describe("sidecar state paths", () => {
  test("defaults to desktop userData for both backend state and discovery", () => {
    const env = createAppEnv("desktop-data", null, {})
    expect(env.XDG_STATE_HOME).toBe("desktop-data")
    expect(sidecarPaths("desktop-data", env)).toEqual({
      stateHome: "desktop-data",
      proxy: join("desktop-data", "opencode", "proxy.json"),
      discovery: join("desktop-data", "sidecar.json"),
    })
  })

  test("uses custom XDG state for proxy reads and discovery", () => {
    const env = createAppEnv("desktop-data", null, { XDG_STATE_HOME: "custom-state" })
    expect(sidecarPaths("desktop-data", env)).toEqual({
      stateHome: "custom-state",
      proxy: join("custom-state", "opencode", "proxy.json"),
      discovery: join("custom-state", "sidecar.json"),
    })
  })

  test("normalizes empty XDG state before the backend imports xdg-basedir", () => {
    expect(createAppEnv("desktop-data", null, { XDG_STATE_HOME: "" }).XDG_STATE_HOME).toBe("desktop-data")
  })

  test("preserves explicit launcher paths and display settings while importing shell tools", () => {
    const explicit = {
      OPENCODE_DB: "configured.db",
      OPENCODE_CONFIG_DIR: "configured-config",
      HAOLAB_DATA_DIR: "configured-data",
      XDG_DATA_HOME: "configured-data",
      XDG_CONFIG_HOME: "configured-config",
      XDG_CACHE_HOME: "configured-cache",
      XDG_STATE_HOME: "configured-state",
      XDG_RUNTIME_DIR: "configured-runtime",
      HOME: "configured-home",
      APPDATA: "configured-appdata",
      DISPLAY: ":1",
      WAYLAND_DISPLAY: "wayland-1",
      XAUTHORITY: "configured-auth",
      DBUS_SESSION_BUS_ADDRESS: "configured-bus",
    }
    const env = createAppEnv(
      "desktop-data",
      { ...Object.fromEntries(Object.keys(explicit).map((key) => [key, "shell-override"])), PATH: "/shell/bin" },
      { ...explicit, PATH: "/launcher/bin" },
    )
    expect(env).toMatchObject(explicit)
    expect(env.PATH).toBe("/shell/bin")
    expect(env.OPENCODE_CLIENT).toBe("desktop")
  })

  test("retains shell proxy imports and the desktop state default", () => {
    const env = createAppEnv(
      "desktop-data",
      { HTTP_PROXY: "http://shell:8080", XDG_STATE_HOME: "shell-state", XDG_CONFIG_HOME: "shell-config" },
      {},
    )
    expect(env.HTTP_PROXY).toBe("http://shell:8080")
    expect(env.XDG_CONFIG_HOME).toBe("shell-config")
    expect(env.XDG_STATE_HOME).toBe("desktop-data")
  })
})
