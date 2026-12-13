import { marked, type Tokens } from "marked"
import { renderMarkdownLink } from "@opencode-ai/ui/markdown-link"

const renderer = new marked.Renderer()

renderer.link = function ({ href, title, tokens }: Tokens.Link) {
  return renderMarkdownLink(href, title, this.parser.parseInline(tokens))
}

export function parseMarkdown(input: string) {
  return marked(input, {
    renderer,
    breaks: false,
    gfm: true,
  })
}
