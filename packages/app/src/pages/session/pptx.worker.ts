import { openDeck, type PreviewMessage } from "./pptx"

let deck: Awaited<ReturnType<typeof openDeck>> | undefined
self.onmessage = async ({ data }: MessageEvent<string | number>) => {
  try {
    if (typeof data === "string") deck = await openDeck(data)
    if (!deck) return
    self.postMessage({ count: deck.count, slide: await deck.slide(typeof data === "number" ? data : 0) } satisfies PreviewMessage)
  } catch (err) {
    const error = err instanceof Error && err.message === "This presentation exceeds the preview limits."
      ? err.message : "Cannot preview this slide or presentation. The file may be damaged, encrypted, or unsupported."
    self.postMessage({ count: deck?.count ?? 0, error } satisfies PreviewMessage)
  }
}
