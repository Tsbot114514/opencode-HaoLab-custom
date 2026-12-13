import { join } from "node:path"

export function sidecarPaths(userDataPath: string, env: NodeJS.ProcessEnv = process.env) {
  const stateHome = env.XDG_STATE_HOME || userDataPath
  return {
    stateHome,
    proxy: join(stateHome, "opencode", "proxy.json"),
    discovery: join(stateHome, "sidecar.json"),
  }
}

export function createAppEnv(
  userDataPath: string,
  shell: Record<string, string> | null,
  env: NodeJS.ProcessEnv = process.env,
) {
  // Shell startup files may replace paths configured by the launcher or desktop data settings.
  const explicit = Object.fromEntries(
    Object.entries(env).filter(
      ([key, value]) =>
        value !== undefined &&
        (/^(OPENCODE_|HAOLAB_|XDG_)/.test(key) ||
          [
            "HOME",
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "DISPLAY",
            "WAYLAND_DISPLAY",
            "XAUTHORITY",
            "DBUS_SESSION_BUS_ADDRESS",
          ].includes(key)),
    ),
  )
  return {
    ...shell,
    ...explicit,
    OPENCODE_EXPERIMENTAL_ICON_DISCOVERY: "true",
    OPENCODE_EXPERIMENTAL_FILEWATCHER: "true",
    OPENCODE_CLIENT: "desktop",
    XDG_STATE_HOME: sidecarPaths(userDataPath, env).stateHome,
  }
}
