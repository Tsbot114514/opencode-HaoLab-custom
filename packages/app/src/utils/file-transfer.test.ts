import { expect, test } from "bun:test"
import { fileTransfer } from "./file-transfer"

const server = { url: "https://example.org/base/", password: "test" }
const headers = { "Content-Type": "application/octet-stream" }

test("does not send files or passwords over a plaintext remote connection", async () => {
  const transfer = fileTransfer({ ...server, url: "http://example.org" }, "/work", async () => {
    throw new Error("Unexpected request")
  })
  await expect(transfer.download("report.pdf")).rejects.toThrow("HTTPS")
})

test("binary transfer uses selected remote, directory and raw bytes", async () => {
  const directory = "D:\\A + B"
  const data = new Uint8Array([255, 0, 128])
  const file = new File([data], "a #.bin")
  const transfer = fileTransfer(server, directory, async (url, init) => {
    const request = new Request(url, init)
    const target = new URL(url)
    expect(target.pathname).toBe("/base/file/transfer")
    expect(target.searchParams.get("directory")).toBe(directory)
    expect(target.searchParams.get("path")).toBe("a/b/a #.bin")
    expect(request.headers.get("authorization")).toBe(`Basic ${btoa("opencode:test")}`)
    if (init.method === "GET") return new Response(data, { headers })
    expect(target.searchParams.get("size")).toBe("3")
    expect(request.method).toBe("PUT")
    expect(new Uint8Array(await request.arrayBuffer())).toEqual(data)
    return new Response(null, { status: 204 })
  })
  await transfer.upload("a\\b", file)
  const blob = await transfer.download("a/b/a #.bin")
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(data)
})

test("rejects collisions, oversized files, truncated bodies and HTML fallbacks", async () => {
  const client = (response: Response) => fileTransfer(server, "/project", async () => response)
  const conflict = client(new Response(null, { status: 409 }))
  await expect(conflict.upload("", new File([], "file"))).rejects.toThrow("already exists")
  const large = new Uint8Array(16 * 1024 * 1024 + 1)
  await expect(conflict.upload("", new File([large], "large"))).rejects.toThrow("16 MiB")
  await expect(client(new Response(large, { headers })).download("large")).rejects.toThrow("16 MiB")
  const short = new Response("x", { headers: { ...headers, "Content-Length": "2" } })
  await expect(client(short).download("short")).rejects.toThrow("Incomplete")
  await expect(client(new Response("<html>")).download("missing")).rejects.toThrow("unavailable")
})
