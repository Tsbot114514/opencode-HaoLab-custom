import { parseDiffFromFile, parsePatchFiles, type FileDiffMetadata } from "@pierre/diffs"
import { formatPatch, parsePatch, structuredPatch } from "diff"
import type { SnapshotFileDiff, VcsFileDiff } from "@opencode-ai/sdk/v2"

type LegacyDiff = {
  file: string
  patch?: string
  before?: string
  after?: string
  additions: number
  deletions: number
  status?: "added" | "deleted" | "modified"
}

type SnapshotDiff = SnapshotFileDiff & { file: string }
type ReviewDiff = SnapshotDiff | VcsFileDiff | LegacyDiff

export type ViewDiff = {
  file: string
  patch: string
  additions: number
  deletions: number
  status?: "added" | "deleted" | "modified"
  fileDiff: FileDiffMetadata
}

const cache = new Map<string, FileDiffMetadata>()
const MAX_CACHE_ENTRIES = 64
const MAX_CACHE_CHARS = 64 * 1024

export const REVIEW_PAGE_SIZE = 50

export function reviewPage<T extends { file: string }>(rows: T[], page: number, focus?: string) {
  const count = Math.max(1, Math.ceil(rows.length / REVIEW_PAGE_SIZE))
  const target = focus ? rows.findIndex((item) => item.file === focus) : -1
  const index = target < 0 ? Math.max(0, Math.min(page, count - 1)) : Math.floor(target / REVIEW_PAGE_SIZE)
  const start = index * REVIEW_PAGE_SIZE
  return { count, index, items: rows.slice(start, start + REVIEW_PAGE_SIZE) }
}

function patch(diff: ReviewDiff) {
  if (typeof diff.patch === "string") {
    try {
      const [patch] = parsePatch(diff.patch)
      const beforeLines: Array<{ text: string; newline: boolean }> = []
      const afterLines: Array<{ text: string; newline: boolean }> = []
      let previous: "-" | "+" | " " | undefined

      const patchIsPartial = patch.hunks.every((h) => h.oldStart > 1)

      for (const hunk of patch.hunks) {
        for (const line of hunk.lines) {
          if (line.startsWith("\\")) {
            if (previous === "-" || previous === " ") {
              const before = beforeLines.at(-1)
              if (before) before.newline = false
            }
            if (previous === "+" || previous === " ") {
              const after = afterLines.at(-1)
              if (after) after.newline = false
            }
            continue
          }

          if (line.startsWith("-")) {
            beforeLines.push({ text: line.slice(1), newline: true })
            previous = "-"
          } else if (line.startsWith("+")) {
            afterLines.push({ text: line.slice(1), newline: true })
            previous = "+"
          } else {
            // context line (starts with ' ')
            beforeLines.push({ text: line.slice(1), newline: true })
            afterLines.push({ text: line.slice(1), newline: true })
            previous = " "
          }
        }
      }

      return {
        before: beforeLines.map((line) => line.text + (line.newline ? "\n" : "")).join(""),
        after: afterLines.map((line) => line.text + (line.newline ? "\n" : "")).join(""),
        patch: diff.patch,
        patchIsPartial,
      }
    } catch {
      return { before: "", after: "", patch: diff.patch, patchIsPartial: false }
    }
  }
  return {
    before: "before" in diff && typeof diff.before === "string" ? diff.before : "",
    after: "after" in diff && typeof diff.after === "string" ? diff.after : "",
    patch: formatPatch(
      structuredPatch(
        diff.file,
        diff.file,
        "before" in diff && typeof diff.before === "string" ? diff.before : "",
        "after" in diff && typeof diff.after === "string" ? diff.after : "",
        "",
        "",
        { context: Number.MAX_SAFE_INTEGER },
      ),
    ),
    patchIsPartial: false,
  }
}

function file(file: string, patch: string, before: string, after: string, partial = false) {
  const key = patch.length <= MAX_CACHE_CHARS ? `${file}\0${patch}` : undefined
  const hit = key ? cache.get(key) : undefined
  if (hit) return hit

  let value: FileDiffMetadata | undefined
  if (partial) value = parsePatchFiles(patch)[0]?.files[0]
  if (value === undefined) value = parseDiffFromFile({ name: file, contents: before }, { name: file, contents: after })

  if (key) {
    if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!)
    cache.set(key, value)
  }
  return value
}

export function normalize(diff: ReviewDiff): ViewDiff {
  const next = patch(diff)
  const fileDiff = file(diff.file, next.patch, next.before, next.after, next.patchIsPartial)
  return {
    file: diff.file,
    patch: next.patch,
    additions: diff.additions,
    deletions: diff.deletions,
    status: diff.status,
    fileDiff,
  }
}

export function text(diff: ViewDiff, side: "deletions" | "additions") {
  if (side === "deletions") return diff.fileDiff.deletionLines.join("")
  return diff.fileDiff.additionLines.join("")
}
