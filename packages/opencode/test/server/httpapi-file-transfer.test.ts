import { expect } from "bun:test"
import { ConfigProvider, Effect, Layer } from "effect"
import { HttpRouter } from "effect/unstable/http"
import fs from "node:fs/promises"
import path from "node:path"
import { HttpApiApp } from "../../src/server/routes/instance/httpapi/server"
import { TestInstance, tmpdir } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.empty)

it.instance(
  "authenticated binary transfer and opt-in strict preview",
  () =>
    Effect.gen(function* () {
      const directory = (yield* TestInstance).directory
      const app = HttpRouter.toWebHandler(
        HttpApiApp.routes.pipe(
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ OPENCODE_SERVER_PASSWORD: "test" }))),
        ),
        { disableLogger: true },
      )
      yield* Effect.addFinalizer(() => Effect.promise(() => app.dispose()))
      const call = (
        name: string,
        body?: Uint8Array<ArrayBuffer>,
        size = body?.length,
        auth = true,
        preview?: boolean,
      ) => {
        const query = new URLSearchParams({ directory, path: name })
        if (size !== undefined) query.set("size", String(size))
        const headers = new Headers({ "content-type": "application/octet-stream" })
        if (auth) headers.set("authorization", `Basic ${btoa("opencode:test")}`)
        if (preview) headers.set("x-opencode-preview", "true")
        const route = preview === undefined ? "transfer" : "content"
        return app.handler(
          new Request(`http://localhost/file/${route}?${query}`, {
            method: body ? "PUT" : "GET",
            headers,
            body,
          }),
          HttpApiApp.context,
        )
      }
      yield* Effect.promise(async () => {
        await using tmp = await tmpdir()
        const outside = tmp.path
        const data = new Uint8Array([0, 255, 1, 128])
        const name = "sub/a + #.bin"
        await fs.mkdir(path.join(directory, "sub"))
        expect((await call(name, data, 4, false)).status).toBe(401)
        expect((await call(name, data)).status).toBe(204)
        expect((await call(name, new Uint8Array([1]))).status).toBe(409)
        const result = await call(name)
        expect(result.status).toBe(200)
        expect(new Uint8Array(await result.arrayBuffer())).toEqual(data)
        const race = await Promise.all([call("race", data), call("race", data)])
        expect(race.map((r) => r.status).sort()).toEqual([204, 409])
        expect((await fs.readdir(directory)).some((entry) => entry.startsWith(".upload-"))).toBe(false)
        await fs.truncate(path.join(directory, "race"), 16777217)
        expect((await call("race")).status).toBe(400)
        await fs.symlink(outside, path.join(directory, "alias"), "junction")
        await fs.writeFile(path.join(outside, "secret"), data)
        expect((await call("alias/secret")).status).toBe(400)
        for (const bad of ["../x", "C:/x", "x:stream", ".opencode/x", "opencode.jsonc", "alias/new"]) {
          expect((await call(bad, data)).status).toBe(400)
        }
        expect(await fs.readdir(outside)).toEqual(["secret"])
        for (const size of [1, 5, 16777217]) expect((await call("invalid", data, size)).status).toBe(400)
        expect((await call("invalid")).status).toBe(400)
        expect((await call("empty.md", new Uint8Array())).status).toBe(204)
        expect((await call("empty.md", undefined, undefined, true, true)).status).toBe(200)
        expect((await call("missing.md", undefined, undefined, true, true)).status).toBe(404)
        expect((await call("missing.md", undefined, undefined, true, false)).status).toBe(200)
      })
    }),
  30000,
)
