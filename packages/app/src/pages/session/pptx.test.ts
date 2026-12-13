import { afterAll, beforeAll, expect, test } from "bun:test"
import { WritableStream, TransformStream, ReadableStream, CompressionStream, DecompressionStream } from "node:stream/web"

// Happy DOM stubs writable streams. Exercise the worker parser against real Web Streams.
const native = { WritableStream, TransformStream, ReadableStream, CompressionStream, DecompressionStream }
const previous = Object.fromEntries(Object.keys(native).map((key) => [key, Reflect.get(globalThis, key)]))
beforeAll(() => { Object.assign(globalThis, native) })
afterAll(() => { Object.assign(globalThis, previous) })
const openDeck = async (content: string) => (await import("./pptx")).openDeck(content)

const ns = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const slide = (tree: string) => `<sld ${ns}><cSld><spTree>${tree}</spTree></cSld></sld>`
const shape = '<sp><spPr><xfrm><off x="100" y="50"/><ext cx="200" cy="100"/></xfrm><solidFill><srgbClr val="00ff00"/></solidFill></spPr><txBody><p><r><t>&lt;Hello&gt;</t></r></p></txBody></sp>'
const pic = '<pic><blipFill><blip r:embed="img"/></blipFill></pic>'
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=", "base64")
async function fixture(overrides: Record<string, string | Uint8Array> = {}) {
  const { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } = await import("@zip.js/zip.js")
  const zip = new ZipWriter(new Uint8ArrayWriter())
  for (const [name, value] of Object.entries({
    "ppt/presentation.xml": `<presentation ${ns}><sldIdLst><sldId r:id="b"/><sldId r:id="a"/></sldIdLst><sldSz cx="1000" cy="500"/></presentation>`,
    "ppt/_rels/presentation.xml.rels": '<Relationships><Relationship Id="a" Target="slides/slide1.xml"/><Relationship Id="b" Target="/ppt/slides/slide2.xml"/></Relationships>',
    "ppt/slides/slide1.xml": slide(pic),
    "ppt/slides/slide2.xml": slide(shape),
    "ppt/slides/_rels/slide1.xml.rels": '<Relationships><Relationship Id="img" Target="../media/pic.png"/></Relationships>',
    "ppt/media/pic.png": png,
    ...overrides,
  })) await zip.add(name, new Uint8ArrayReader(typeof value === "string" ? new TextEncoder().encode(value) : value), { useWebWorkers: false })
  return Buffer.from(await zip.close()).toString("base64")
}

test("follows presentation order and renders text geometry and an internal PNG", async () => {
  const deck = await openDeck(await fixture())
  expect(deck.count).toBe(2)
  const first = await deck.slide(0)
  expect(first.aspect).toBe(2)
  expect(first.boxes[0]).toMatchObject({ text: "<Hello>", bg: "#00ff00", x: 10, y: 10, w: 20, h: 20 })
  expect((await deck.slide(1)).boxes[0].image?.type).toBe("image/png")
})

test("ignores external relationships even when they name a valid embedded image", async () => {
  const deck = await openDeck(await fixture({ "ppt/slides/_rels/slide1.xml.rels": '<Relationships><Relationship Id="img" TargetMode="External" Target="../media/pic.png"/></Relationships>' }))
  expect((await deck.slide(1)).boxes).toEqual([])
})

test("rejects non-PNG content masquerading as a picture", async () => {
  const deck = await openDeck(await fixture({ "ppt/media/pic.png": '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.org"/></svg>' }))
  expect((await deck.slide(1)).boxes).toEqual([])
})

test("rejects oversized payloads and invalid archives", async () => {
  const { maxDeck } = await import("./pptx")
  await expect(openDeck("a".repeat(Math.ceil(maxDeck / 3) * 4 + 1))).rejects.toThrow("limits")
  await expect(openDeck(btoa("not a presentation"))).rejects.toThrow()
})

test("limits inflated XML and rejects DTDs without breaking other slides", async () => {
  const deck = await openDeck(await fixture({ "ppt/slides/slide1.xml": " ".repeat(1024 * 1024 + 1), "ppt/slides/slide2.xml": "<!DOCTYPE sld>" + slide(shape) }))
  await expect(deck.slide(1)).rejects.toThrow("limits")
  await expect(deck.slide(0)).rejects.toThrow("Invalid")
})
