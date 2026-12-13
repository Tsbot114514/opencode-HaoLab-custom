import * as InstanceState from "@/effect/instance-state"
import { Project } from "@/project/project"
import { ProjectID } from "@/project/schema"
import { ProjectBackup } from "@/project/backup"
import { ProjectTransfer } from "@/project/transfer"
import { ServerAuth } from "@/server/auth"
import { GlobalBus } from "@/bus/global"
import { SessionStatus } from "@/session/status"
import { InstanceStore } from "@/project/instance-store"
import { ProjectBackupApiError } from "../groups/project"
import { Effect, Layer, Stream } from "effect"
import { HttpServerResponse } from "effect/unstable/http"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import path from "node:path"
import { InstanceHttpApi } from "../api"
import { markInstanceForReload } from "../lifecycle"

export const projectHandlers = HttpApiBuilder.group(InstanceHttpApi, "project", (handlers) =>
  Effect.gen(function* () {
    const svc = yield* Project.Service
    const status = yield* SessionStatus.Service
    const instances = yield* InstanceStore.Service
    const auth = yield* ServerAuth.Config
    const transfers = ProjectTransfer.create()
    const failure = (error: unknown) =>
      new ProjectBackupApiError({ message: error instanceof Error ? error.message : String(error) })
    const transfer = Effect.fn("ProjectHttpApi.transfer")(function* () {
      if (!ServerAuth.required(auth)) return yield* failure("Server password required for project transfer")
      return (yield* InstanceState.context).directory
    })
    const restore = async (payload: {
      path: string
      directory: string
      mode?: "merge" | "replace"
      verify?: boolean
      safetyBackup?: boolean
      previewToken?: string
    }) => {
      const result = await ProjectBackup.restore({
        ...payload,
        resolveProject: (directory) =>
          Effect.runPromise(svc.fromDirectory(directory, { persist: false, cacheIdentity: false })).then(
            (result) => result.project,
          ),
        active: () => Effect.runPromise(status.active()),
        invalidate: (directory) => Effect.runPromise(instances.disposeUnder(directory)),
      })
      // Notify clients even if the requesting HTTP fiber was interrupted during apply.
      GlobalBus.emit("event", {
        payload: { type: Project.Event.Restored.type, properties: { directory: result.directory } },
      })
      return result
    }

    const list = Effect.fn("ProjectHttpApi.list")(function* () {
      return yield* svc.list()
    })

    const current = Effect.fn("ProjectHttpApi.current")(function* () {
      return (yield* InstanceState.context).project
    })

    const initGit = Effect.fn("ProjectHttpApi.initGit")(function* () {
      const ctx = yield* InstanceState.context
      const next = yield* svc.initGit({ directory: ctx.directory, project: ctx.project })
      if (next.id === ctx.project.id && next.vcs === ctx.project.vcs && next.worktree === ctx.project.worktree)
        return next
      yield* markInstanceForReload(ctx, {
        directory: ctx.directory,
        worktree: ctx.directory,
        project: next,
      })
      return next
    })

    const update = Effect.fn("ProjectHttpApi.update")(function* (ctx: {
      params: { projectID: ProjectID }
      payload: Project.UpdatePayload
    }) {
      return yield* svc.update({ ...ctx.payload, projectID: ctx.params.projectID })
    })

    return handlers
      .handle("list", list)
      .handle("current", current)
      .handle("initGit", initGit)
      .handle("update", update)
      .handle("backup", ({ payload }) =>
        Effect.gen(function* () {
          const ctx = yield* InstanceState.context
          const active = yield* status.active()
          return yield* Effect.tryPromise({
            try: () => ProjectBackup.backup({ directory: ctx.directory, path: payload.path, active }),
            catch: (error) =>
              new ProjectBackupApiError({ message: error instanceof Error ? error.message : String(error) }),
          })
        }),
      )
      .handle("inspectBackup", ({ payload }) =>
        Effect.tryPromise({
          try: () => ProjectBackup.inspect(payload),
          catch: (error) =>
            new ProjectBackupApiError({ message: error instanceof Error ? error.message : String(error) }),
        }),
      )
      .handle("restore", ({ payload }) => Effect.tryPromise({ try: () => restore(payload), catch: failure }))
      .handle("openTransfer", ({ payload, query }) =>
        Effect.gen(function* () {
          const directory = yield* transfer()
          if (
            payload.role === "source" &&
            (!query.directory ||
              !path.isAbsolute(query.directory) ||
              path.resolve(query.directory) !== path.resolve(directory))
          )
            return yield* failure("Select a source project by absolute directory")
          const input = payload.role === "source" ? { ...payload, active: yield* status.active() } : payload
          return yield* Effect.tryPromise({ try: () => transfers.open(directory, input), catch: failure })
        }),
      )
      .handle("readTransfer", ({ headers, query }) =>
        Effect.gen(function* () {
          const directory = yield* transfer()
          const bytes = yield* Effect.tryPromise({
            try: () => transfers.read(headers["x-opencode-transfer"], directory, query.offset),
            catch: failure,
          })
          return HttpServerResponse.uint8Array(bytes, {
            contentType: "application/octet-stream",
            headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
          })
        }),
      )
      .handleRaw("writeTransfer", ({ headers, query, request }) =>
        Effect.gen(function* () {
          const directory = yield* transfer()
          if (request.headers["content-type"] !== "application/octet-stream")
            return yield* failure("Expected binary data")
          const bytes = Buffer.alloc(ProjectTransfer.block)
          let used = 0
          yield* request.stream.pipe(
            Stream.mapError(failure),
            Stream.runForEach((part) => {
              if (part.length + used > bytes.length) return Effect.fail(failure("Transfer block too large"))
              bytes.set(part, used)
              used += part.length
              return Effect.void
            }),
          )
          yield* Effect.tryPromise({
            try: () =>
              transfers.write(headers["x-opencode-transfer"], directory, query.offset, bytes.subarray(0, used)),
            catch: failure,
          })
        }),
      )
      .handle("mergeTransfer", ({ payload }) =>
        Effect.gen(function* () {
          const directory = yield* transfer()
          return yield* Effect.tryPromise({
            try: () =>
              transfers.merge(payload.id, directory, (path) =>
                restore({ path, directory: payload.directory, mode: "merge", verify: true, safetyBackup: true }),
              ),
            catch: failure,
          })
        }),
      )
      .handle("closeTransfer", ({ payload }) =>
        Effect.gen(function* () {
          yield* transfer()
          yield* Effect.tryPromise({ try: () => transfers.discard(payload.id), catch: failure })
        }),
      )
  }),
).pipe(Layer.provide(ServerAuth.Config.defaultLayer))
