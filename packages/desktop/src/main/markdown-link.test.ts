import { expect, test } from "bun:test"
import { createMarkdownParser } from "@opencode-ai/ui/context/marked"
import { parseMarkdown } from "./markdown"

for (const mode of ["web", "desktop"]) {
  test(`${mode} keeps file links inert and web links navigable`, async () => {
    const parser = createMarkdownParser(mode === "web" ? undefined : async (src) => parseMarkdown(src))
    const html = await parser.parse("[`report`](docs/report.pdf) [web](https://example.org/?a=1&b=2) [bad](other:launch)")
    expect(html).toContain('<span data-workspace-href="docs/report.pdf"><code>report</code></span>')
    expect(html).toContain('href="https://example.org/?a=1&amp;b=2"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html.match(/<a /g)).toHaveLength(1)
  })
}
