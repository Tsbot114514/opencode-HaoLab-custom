# HaoLab Desktop On Ubuntu 22.04

## Validated Candidate

HaoLab OpenCode 1.15.20 was built on native Ubuntu 22.04 amd64 and installed
on Ubuntu 22.04.5 with glibc 2.35, GNOME, and XRDP.

Artifacts are in `packages/desktop/dist/linux-1.15.20/`:

| Artifact | SHA256 |
| --- | --- |
| `HaoLab-OpenCode-linux-amd64.deb` | `43d252bf5e61dde1d4feb075ac973e27226a3dee82017b0401b02fa3fde4edc9` |
| `HaoLab-OpenCode-linux-x64.tar.gz` | `fefd0b53089a50f879473deec4b4eb0b4a4a87f50306f3f22e03fab4a54c5bf5` |

The package name is `haolab-opencode`. The application-menu entry is
`HaoLab OpenCode`; the inherited executable is
`/opt/HaoLab OpenCode/@opencode-aidesktop`.

```sh
sudo apt install ./HaoLab-OpenCode-linux-amd64.deb
```

Run from a normal graphical user session, not as root. The desktop includes
Electron, its Node runtime, the server bundle, native PTY/watcher modules,
and the Linux remote helper. Bun and Go are build dependencies only.

## Native Build

Validated toolchain: Bun 1.3.14, Node 24.13.0, Go 1.26.6, Electron 41.2.1.
Use a clean Linux workspace; do not copy Windows `node_modules`.

From the repository root, install the frozen workspace dependencies, then
run build and packaging commands from the desktop package:

```sh
bun install --frozen-lockfile
export OPENCODE_CHANNEL=prod
export OPENCODE_BRANDING=haolab
export OPENCODE_VERSION=1.15.20
export HAOLAB_REMOTE_ARCH=x64
export MODELS_DEV_API_JSON=/absolute/path/to/production-models-api.json
cd packages/desktop
bun run build
bun run package:linux --dir --x64 --publish never
bun run package:linux deb tar.gz --x64 --publish never --prepackaged dist/linux-unpacked
```

`MODELS_DEV_API_JSON` must be a saved production `models.dev/api.json`, not
an incomplete test fixture. Record its checksum with the source snapshot.
The helper and native PTY selection currently use the build host OS; simply
passing `--linux` to electron-builder on Windows is not a valid cross-build.

The delivered candidate used an isolated Ubuntu 22.04 Docker build, a
verified cached Electron archive, and a temporary configuration importing
the repository builder configuration. That configuration also excluded
unused musl-only watcher/msgpackr variants for this glibc-specific artifact.
The source snapshot included the intended local working-tree changes;
it is not reproducible from the base commit alone. No release was published.

## Linux Adaptations

- Select the watcher binding without assuming `OPENCODE_LIBC` exists at runtime; retain explicit CLI glibc/musl target precedence.
- Embed the requested backend version in the Node build.
- Reuse live windows on activation, clear destroyed references, quit after the last Linux/Windows window closes, and await sidecar shutdown.
- Queue cold-start `opencode://` arguments.
- Resolve packaged window icons from the app resource location.
- Enforce mode `0600` on new and existing sidecar credential files.
- Use one XDG state root for persisted proxy settings and sidecar discovery.
- Preserve launcher-selected XDG/data and display/session variables when importing shell tool paths.
- Supply the HaoLab Linux maintainer name without inventing a contact address.

No default GPU-disable flag, sandbox bypass, system AppArmor change, XRDP
reconfiguration, route change, or campus-authentication service was added.

## Validation

Linux package-local checks passed: desktop typecheck, 50 desktop tests,
backend typecheck, and all nine watcher tests. A Windows run of the full
watcher integration suite timed out once on its existing create/update/delete
test; the focused ABI regression tests and Linux integration run passed.

The installed `.deb` and portable archive both loaded native PTY, watcher,
and msgpackr bindings using the packaged Electron runtime. All 13 packaged
ELF files were x86-64 with no missing linked libraries; the highest glibc
requirement was 2.28. The Go helper was static and executable.

Real-host GUI smoke tests used a separate authenticated Xvfb display,
session DBus, and disposable HOME/XDG profile. Verified renderer loading,
authenticated health HTTP 200, unauthenticated HTTP 401, credential-file
permissions, last-window close/sidecar cleanup, reopening, PTY output,
and native file events. No test profile or debugging listener was left running.

These tests do not establish interactive XRDP clipboard, tray, audio, physical
GPU acceleration, provider credentials, or model-request functionality.
Do not force software rendering unless the actual session demonstrates a need.

## Updates

The current release source does not contain the matching `latest-linux.yml`.
The app therefore displays an update-check warning/HTTP 404. It is not proof
that the installed app failed to start. Automatic Linux updates are not
validated; use manually verified packages until matching Linux artifacts and
metadata are published and the installation/relaunch flow is tested.

## v2rayN Companion

The unmodified official v2rayN 7.21.3 Linux x64 ZIP was separately verified
and launched successfully on the same Ubuntu 22.04 host. Its archive SHA256 is:

```text
de08d2dc51771c5571d93d1491a09ccf63591ab6ec9178826cd6b40b4efb5a4b
```

Official asset:
`https://github.com/2dust/v2rayN/releases/download/7.21.3/v2rayN-linux-64.zip`.

The newer 7.25.6 ZIP failed because its bundled SQLite requires glibc 2.38;
its `.deb` also declares dependencies newer than Ubuntu 22.04. Do not blindly
update to that candidate or upgrade system glibc to accommodate it.
The working installation uses the complete official 7.21.3 payload, not a
replacement SQLite library. Subscription/node import, TUN, system proxy,
and actual proxy connectivity were not configured or tested.
