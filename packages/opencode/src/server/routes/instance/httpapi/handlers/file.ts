import * as InstanceState from "@/effect/instance-state"
import { File } from "@/file"
import { Ripgrep } from "@/file/ripgrep"
import { Transfer } from "@/file/transfer"
import { ServerAuth } from "@/server/auth"
import { AppFileSystem } from "@opencode-ai/core/filesystem"
import { Effect, Layer } from "effect"
import { HttpServerResponse } from "effect/unstable/http"
import path from "node:path"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { InstanceHttpApi } from "../api"
import { ConflictError, ForbiddenError, InvalidRequestError, notFound } from "../errors"

export const fileHandlers = HttpApiBuilder.group(InstanceHttpApi, "file", (handlers) =>
  Effect.gen(function* () {
    const svc = yield* File.Service
    const ripgrep = yield* Ripgrep.Service
    const fs = yield* AppFileSystem.Service
    const auth = yield* ServerAuth.Config

    const project = Effect.fn("FileHttpApi.project")(function* (directory: string) {
      const ctx = yield* InstanceState.context
      if (!ServerAuth.required(auth)) return yield* new ForbiddenError({ message: "Server password required" })
      if (!path.isAbsolute(directory) || path.resolve(directory) !== path.resolve(ctx.directory)) {
        return yield* new ForbiddenError({ message: "Select a project directory" })
      }
      return ctx.directory
    })

    const findText = Effect.fn("FileHttpApi.findText")(function* (ctx: { query: { pattern: string } }) {
      return (yield* ripgrep
        .search({ cwd: (yield* InstanceState.context).directory, pattern: ctx.query.pattern, limit: 10 })
        .pipe(Effect.orDie)).items
    })

    const findFile = Effect.fn("FileHttpApi.findFile")(function* (ctx: {
      query: { query: string; dirs?: "true" | "false"; type?: "file" | "directory"; limit?: number }
    }) {
      return yield* svc.search({
        query: ctx.query.query,
        limit: ctx.query.limit ?? 10,
        dirs: ctx.query.dirs !== "false",
        type: ctx.query.type,
      })
    })

    const findSymbol = Effect.fn("FileHttpApi.findSymbol")(function* () {
      return []
    })

    const list = Effect.fn("FileHttpApi.list")(function* (ctx: { query: { path: string } }) {
      return yield* svc.list(ctx.query.path)
    })

    const editable = Effect.fn("FileHttpApi.editable")(function* (ctx: { query: { path: string } }) {
      return yield* svc.readEditable(ctx.query.path)
    })

    const write = Effect.fn("FileHttpApi.write")(function* (ctx: {
      payload: { path: string; content: string; expectedRevision: string }
    }) {
      return yield* svc
        .writeEditable(ctx.payload)
        .pipe(
          Effect.mapError(
            (error) => new ConflictError({ message: "File changed since it was opened", resource: error.path }),
          ),
        )
    })

    const status = Effect.fn("FileHttpApi.status")(function* () {
      return yield* svc.status()
    })

    return handlers
      .handle("findText", findText)
      .handle("findFile", findFile)
      .handle("findSymbol", findSymbol)
      .handle("list", list)
      .handle("content", ({ query, request }) =>
        Effect.gen(function* () {
          const result = yield* svc.read(query.path)
          // SDK callers historically receive empty content for missing files.
          if (!result.content && request.headers["x-opencode-preview"] === "true") {
            const full = path.join((yield* InstanceState.context).directory, query.path)
            if (!(yield* fs.isFile(full))) return yield* notFound("File not found")
          }
          return result
        }),
      )
      .handleRaw("upload", ({ query, request }) =>
        Effect.gen(function* () {
          const directory = yield* project(query.directory)
          if (request.headers["content-type"] !== "application/octet-stream") {
            return yield* new InvalidRequestError({ message: "Expected binary upload" })
          }
          yield* Transfer.upload(directory, query.path, query.size, request.stream).pipe(
            Effect.mapError(({ message, conflict }) =>
              conflict ? new ConflictError({ message }) : new InvalidRequestError({ message }),
            ),
          )
        }),
      )
      .handle("download", ({ query }) =>
        Effect.gen(function* () {
          const directory = yield* project(query.directory)
          const bytes = yield* Transfer.download(directory, query.path).pipe(
            Effect.mapError(({ message }) => new InvalidRequestError({ message })),
          )
          return HttpServerResponse.uint8Array(bytes, {
            contentType: "application/octet-stream",
            headers: {
              "content-disposition": "attachment",
              "cache-control": "no-store",
              "x-content-type-options": "nosniff",
            },
          })
        }),
      )
      .handle("editable", editable)
      .handle("write", write)
      .handle("status", status)
  }),
).pipe(Layer.provide(ServerAuth.Config.defaultLayer))
