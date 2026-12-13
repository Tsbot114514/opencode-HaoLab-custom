import { expect } from "bun:test"
import { randomBytes } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { ConfigProvider, Effect, Layer } from "effect"
import { HttpRouter } from "effect/unstable/http"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { Global } from "@opencode-ai/core/global"
import { HttpApiApp } from "@/server/routes/instance/httpapi/server"
import { Session } from "@/session/session"
import { ProjectTransfer } from "@/project/transfer"
import { TestInstance, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.mergeAll(Session.defaultLayer, CrossSpawnSpawner.defaultLayer))

it.instance(
  "relay authenticated migration blocks, then merge once into a separate workspace",
  () =>
    Effect.gen(function* () {
      const source = (yield* TestInstance).directory
      const manager = yield* tmpdirScoped()
      const destination = path.join(manager, "copy")
      const session = yield* Session.Service
      const info = yield* session.create({ title: "Portable session" })
      const peer = (password: string, directory: string) => {
        const app = HttpRouter.toWebHandler(
          HttpApiApp.routes.pipe(
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENCODE_SERVER_PASSWORD: password }))),
          ),
          { disableLogger: true },
        )
        const call = (action: string, body?: object, id?: string, offset = 0, secret = password) => {
          const url = new URL(`http://localhost/project/transfer/${action}`)
          url.searchParams.set("directory", directory)
          const headers = new Headers({ authorization: `Basic ${btoa(`opencode:${secret}`)}` })
          if (id) {
            headers.set("x-opencode-transfer", id)
            url.searchParams.set("offset", String(offset))
          }
          if (body) headers.set("content-type", id ? "application/octet-stream" : "application/json")
          return app.handler(
            new Request(url, {
              method: !body ? "GET" : id ? "PUT" : "POST",
              headers,
              body: body instanceof ArrayBuffer ? body : JSON.stringify(body),
            }),
            HttpApiApp.context,
          )
        }
        return { call, dispose: app.dispose }
      }
      const a = peer("one", source)
      const b = peer("two", manager)
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          await Promise.all([a.dispose(), b.dispose()])
        }),
      )
      const data = randomBytes(ProjectTransfer.block + 4096)
      const archive = yield* Effect.promise(async () => {
        await fs.mkdir(destination)
        await fs.writeFile(path.join(destination, "only-here"), "keep")
        await fs.writeFile(path.join(source, "file.bin"), data)
        expect((await a.call("open", { role: "source" }, undefined, 0, "two")).status).toBe(401)
        const response = await a.call("open", { role: "source" })
        expect(response.status).toBe(200)
        return response.json()
      })
      // Both isolated HTTP handlers share the fixture's database. Simulate an empty receiving database.
      yield* session.remove(info.id)
      yield* Effect.promise(async () => {
        await fs.rm(path.join(Global.Path.data, "session", info.id), { recursive: true, force: true })
        const opened = await b.call("open", { role: "target", size: archive.size, sha256: archive.sha256 })
        expect(opened.status).toBe(200)
        const target = await opened.json()
        const merge = () => b.call("merge", { id: target.id, directory: destination })
        try {
          expect(archive.size).toBeGreaterThan(archive.block)
          expect((await merge()).status).toBe(400)
          for (let offset = 0; offset < archive.size; offset += archive.block) {
            const read = await a.call("chunk", undefined, archive.id, offset)
            expect(read.status).toBe(200)
            const bytes = await read.arrayBuffer()
            expect((await b.call("chunk", bytes, target.id, offset)).status).toBe(204)
            expect((await b.call("chunk", bytes, target.id, offset)).status).toBe(400)
          }
          const response = await merge()
          const result = await response.json()
          expect(result).toMatchObject({ directory: destination, sessions: 1 })
          expect(result.safetyPath).toBeString()
          expect(await fs.readFile(path.join(destination, "file.bin"))).toEqual(data)
          expect(await fs.readFile(path.join(destination, "only-here"), "utf8")).toBe("keep")
          expect((await merge()).status).toBe(400)
        } finally {
          await b.call("close", { id: target.id })
          await a.call("close", { id: archive.id })
        }
        expect((await a.call("chunk", undefined, archive.id)).status).toBe(400)
      })
      const restored = yield* session.get(info.id)
      expect(restored.directory).toBe(destination)
      expect(restored.title).toBe(info.title)
      yield* session.remove(info.id)
    }),
  60_000,
)

it.live("a bad SHA-256 or wrong scope never reaches restore", () =>
  Effect.promise(async () => {
    const transfers = ProjectTransfer.create()
    const { id } = await transfers.open("manager", { role: "target", sha256: "0".repeat(64), size: 3 })
    try {
      const data = new Uint8Array(3)
      await expect(transfers.write(id, "other", 0, data)).rejects.toThrow("Invalid or expired")
      await transfers.write(id, "manager", 0, data)
      await expect(
        transfers.merge(id, "manager", async () => {
          throw new Error("Unexpected apply")
        }),
      ).rejects.toThrow("corrupted")
    } finally {
      await transfers.discard(id)
    }
  }),
)
