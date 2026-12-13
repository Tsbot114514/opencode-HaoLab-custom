import { DOMParser } from "@xmldom/xmldom"
import { Uint8ArrayReader, ZipReader, type Entry } from "@zip.js/zip.js"

const mib = 1024 * 1024
export const maxDeck = 16 * mib
const invalid = () => new Error("Invalid or unsupported PowerPoint presentation.")
const limit = () => new Error("This presentation exceeds the preview limits.")
const children = (el: Element | undefined, name?: string) =>
  Array.from(el?.childNodes ?? []).filter((n): n is Element => n.nodeType === 1 && (!name || (n as Element).localName === name))
const child = (el: Element | undefined, name: string) => children(el, name)[0]
const number = (el: Element | undefined, attr: string) => Number(el?.getAttribute(attr) || NaN)
const id = (el: Element, attr: string) => Array.from(el.attributes).find((a) => a.localName === attr && a.namespaceURI?.endsWith("/relationships"))?.value ?? ""
const color = (fill?: Element) => {
  const value = child(child(fill, "solidFill"), "srgbClr")?.getAttribute("val")
  return value && /^[\da-f]{6}$/i.test(value) ? `#${value}` : undefined
}

async function extract(entry: Entry | undefined, max: number) {
  if (!entry?.getData || entry.encrypted) throw invalid()
  if (entry.uncompressedSize > max) throw limit()
  const data = new Uint8Array(entry.uncompressedSize)
  let offset = 0
  await entry.getData(new WritableStream<Uint8Array>({ write(chunk) {
    if (chunk.length > data.length - offset) throw limit()
    data.set(chunk, offset)
    offset += chunk.length
  } }), { useWebWorkers: false, checkSignature: true })
  if (offset !== data.length) throw invalid()
  return data
}

export async function openDeck(encoded: string) {
  if (encoded.length > Math.ceil(maxDeck / 3) * 4) throw limit()
  const raw = atob(encoded)
  if (raw.length > maxDeck) throw limit()
  const data = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i)
  const reader = new ZipReader(new Uint8ArrayReader(data))
  const entries = new Map<string, Entry>()
  for await (const e of reader.getEntriesGenerator()) {
    if (entries.size >= 4096) throw limit()
    if (entries.has(e.filename)) throw invalid()
    entries.set(e.filename, e)
  }
  const xml = async (path: string, root: string) => {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await extract(entries.get(path), mib))
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw invalid()
    if ((text.match(/</g)?.length ?? 0) > 24000) throw limit()
    const el = new DOMParser({ errorHandler: () => { throw invalid() } }).parseFromString(text, "application/xml").documentElement
    if (el?.localName !== root) throw invalid()
    return el
  }
  const relationships = async (path: string) => new Map(children(await xml(path, "Relationships"), "Relationship")
    .filter((r) => !r.hasAttribute("TargetMode") || r.getAttribute("TargetMode") === "Internal")
    .map((r) => [r.getAttribute("Id"), r.getAttribute("Target") ?? ""]))
  const pres = await xml("ppt/presentation.xml", "presentation")
  const rels = await relationships("ppt/_rels/presentation.xml.rels")
  const slides = children(child(pres, "sldIdLst"), "sldId").map((s) => {
    const target = rels.get(id(s, "id"))?.replace(/^\/ppt\//, "")
    if (!target || !/^slides\/[\w-]+\.xml$/.test(target)) throw invalid()
    return target.slice(7)
  })
  if (!slides.length) throw invalid()
  if (slides.length > 512) throw limit()
  const w = number(child(pres, "sldSz"), "cx") || 9144000
  const h = number(child(pres, "sldSz"), "cy") || 6858000
  if (!(w > 0 && h > 0 && w / h >= 0.25 && w / h <= 5)) throw invalid()

  return { count: slides.length, async slide(index: number) {
    const name = slides[index]
    if (!name) throw invalid()
    const content = child(await xml(`ppt/slides/${name}`, "sld"), "cSld")
    const tree = child(content, "spTree")
    if (!tree) throw invalid()
    const shapes = children(tree).filter((s) => s.localName === "sp" || s.localName === "pic")
    if (shapes.length > 256) throw limit()
    const path = `ppt/slides/_rels/${name}.rels`
    const media = entries.has(path) ? await relationships(path) : new Map<string, string>()
    const boxes = []
    let bytes = 0
    let pixels = 0
    let row = 0
    for (const s of shapes) {
      const sp = child(s, "spPr")
      const transform = child(sp, "xfrm")
      const off = child(transform, "off")
      const ext = child(transform, "ext")
      const body = child(s, "txBody")
      const paragraphs = children(body, "p")
      const text = paragraphs.map((p) => children(p).map((r) => r.localName === "br" ? "\n" : child(r, "t")?.textContent ?? "").join("")).join("\n")
      const font = child(child(paragraphs[0], "r"), "rPr")
      const bg = color(sp)
      let image: Blob | undefined
      if (s.localName === "pic") {
        const blip = child(child(s, "blipFill"), "blip")
        const match = blip && /^(?:\.\.\/|\/ppt\/)media\/([\w.-]+\.png)$/i.exec(media.get(id(blip, "embed")) ?? "")
        const entry = match && entries.get(`ppt/media/${match[1]}`)
        if (entry && entry.uncompressedSize <= 4 * mib && bytes + entry.uncompressedSize <= 8 * mib) {
          bytes += entry.uncompressedSize
          const data = await extract(entry, 4 * mib)
          const png = staticPng(data, 8_000_000 - pixels)
          if (png) { image = png.blob; pixels += png.pixels }
        }
      }
      if (!text && !bg && !image) continue
      const ratio = (n: number, max: number, fallback: number) => Number.isFinite(n) ? Math.min(200, Math.max(-100, 100 * n / max)) : fallback
      boxes.push({ text, image, bg, color: color(font), bold: font?.getAttribute("b") === "1",
        ellipse: child(sp, "prstGeom")?.getAttribute("prst") === "ellipse",
        x: ratio(number(off, "x"), w, 5), y: ratio(number(off, "y"), h, 5 + row * 17),
        w: ratio(number(ext, "cx"), w, 90), h: ratio(number(ext, "cy"), h, 50),
        size: Math.min(20, Math.max(0.5, (number(font, "sz") || 2000) * 12700 / w)),
      })
      if (!off) row++
    }
    return { boxes, aspect: w / h, background: color(child(child(content, "bg"), "bgPr")) }
  } }
}

// Only pass static PNG raster chunks to the browser, never active formats, profiles, or animations.
function staticPng(data: Uint8Array<ArrayBuffer>, remaining: number) {
  if (data.length < 45) return
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) return
  const width = view.getUint32(16), height = view.getUint32(20)
  const pixels = width * height
  if (!pixels || width > 4096 || height > 4096 || pixels > remaining) return
  const chunks = [data.subarray(0, 33)]
  for (let i = 33, n = 0; i + 12 <= data.length && n < 4096; n++) {
    const end = i + 12 + view.getUint32(i)
    if (end > data.length) return
    const type = String.fromCharCode(...data.subarray(i + 4, i + 8))
    if (["IHDR", "acTL"].includes(type)) return
    if (["PLTE", "IDAT", "tRNS", "IEND"].includes(type)) chunks.push(data.subarray(i, end))
    if (type === "IEND") return { pixels, blob: new Blob(chunks, { type: "image/png" }) }
    i = end
  }
}

export type Slide = Awaited<ReturnType<Awaited<ReturnType<typeof openDeck>>["slide"]>>
export type PreviewMessage = { count: number; slide?: Slide; error?: string }
