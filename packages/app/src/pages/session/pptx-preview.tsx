import { createEffect, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type { PreviewMessage, Slide } from "./pptx"

export function PptxPreview(props: { content: string; legacy: boolean }) {
  const [state, set] = createStore({ index: 0, count: 0, busy: false, error: "", slide: undefined as Slide | undefined })
  let send: ((index: number) => void) | undefined
  createEffect(() => {
    const content = props.content
    set({ index: 0, count: 0, busy: false, error: "", slide: undefined })
    if (props.legacy) return void set("error", "Legacy .ppt files cannot be previewed. Save a copy as .pptx to preview it here.")
    if (!content) return void set("error", "No presentation data is available. The preview limit is 16 MiB.")
    if (content.length > Math.ceil(16 * 1024 * 1024 / 3) * 4) return void set("error", "This presentation exceeds the 16 MiB preview limit.")
    let worker: Worker
    try { worker = new Worker(new URL("./pptx.worker.ts", import.meta.url), { type: "module" }) }
    catch { return void set("error", "The presentation preview could not start.") }
    let timer: ReturnType<typeof setTimeout>
    const stop = () => { clearTimeout(timer); worker.terminate(); send = undefined }
    const fail = () => { stop(); set({ busy: false, count: 0, error: "Presentation preview stopped. The file could not be rendered safely." }) }
    const request = (data: string | number) => {
      set({ index: typeof data === "number" ? data : 0, error: "", busy: true, slide: undefined })
      timer = setTimeout(fail, 10000)
      worker.postMessage(data)
    }
    worker.onerror = fail
    worker.onmessageerror = fail
    worker.onmessage = ({ data }: MessageEvent<PreviewMessage>) => {
      clearTimeout(timer)
      set({ busy: false, count: data.count, slide: data.slide, error: data.error ?? "" })
    }
    send = request
    onCleanup(stop)
    request(content)
  })

  return <section class="px-4 py-3 space-y-3 text-text-base" aria-label="PowerPoint preview">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <strong>Simplified slide preview</strong>
      <Show when={state.count > 0}><div class="flex items-center gap-3">
        <button type="button" class="disabled:opacity-40" disabled={state.busy || state.index === 0} onClick={() => send?.(state.index - 1)}>Previous</button>
        <span aria-live="polite">Slide {state.index + 1} / {state.count}</span>
        <button type="button" class="disabled:opacity-40" disabled={state.busy || state.index + 1 >= state.count} onClick={() => send?.(state.index + 1)}>Next</button>
      </div></Show>
    </div>
    <Show when={state.busy || state.error}><p role="status">{state.error || "Loading slide..."}</p></Show>
    <Show when={state.slide} keyed>{(slide) => <>
      <div class="relative overflow-hidden border border-border-weak-base" style={{ "aspect-ratio": slide.aspect, "container-type": "inline-size", background: slide.background ?? "white", color: "black" }}>
        <For each={slide.boxes}>{(box) => {
          const url = box.image && URL.createObjectURL(box.image)
          if (url) onCleanup(() => URL.revokeObjectURL(url))
          return <div class="absolute overflow-hidden whitespace-pre-wrap break-words leading-tight" style={{ left: `${box.x}%`, top: `${box.y}%`, width: `${box.w}%`, height: `${box.h}%`, background: box.bg, color: box.color, "border-radius": box.ellipse ? "50%" : undefined, "font-size": `${box.size}cqw`, "font-weight": box.bold ? 700 : 400 }}>
            <Show when={url}>{(src) => <img class="size-full object-contain" src={src()} alt="Embedded slide picture" />}</Show>{box.text}
          </div>
        }}</For>
      </div>
      <p class="text-text-weak">{slide.boxes.length ? "" : "No supported content on this slide. "}Text, simple shapes and embedded PNGs only. Layout may differ from PowerPoint.</p>
    </>}</Show>
  </section>
}
