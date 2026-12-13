export function normalizeLatexDelimiters(markdown: string) {
  return markdown
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g)
    .map((part, index) => {
      if (index % 2 === 1) return part
      return part
        .replace(/^([\t ]*)\\\[[\t ]*\r?\n([\s\S]*?)\r?\n[\t ]*\\\][\t ]*$/gm, (_, indent, math) => {
          return `${indent}$$\n${escapePercent(math)}\n${indent}$$`
        })
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, math) => `$$\n${escapePercent(math)}\n$$`)
        .replace(/\\\((.*?)\\\)/g, (_, math) => `$${escapePercent(math)}$`)
    })
    .join("")
}

function escapePercent(math: string) {
  return math.replace(/(^|[^\\])((?:\\\\)*)%/g, "$1$2\\%")
}

export function decodeMathEntities(math: string) {
  // Decode once, and only inside math tokens; never turn ordinary Markdown into raw HTML.
  return math.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, name: string) => {
    if (name.startsWith("#")) {
      const point = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
        ? String.fromCodePoint(point)
        : entity
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[name.toLowerCase()]
  })
}
