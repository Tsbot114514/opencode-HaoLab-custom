import { describe, expect, test } from "bun:test"
import { createMarkdownParser } from "@opencode-ai/ui/context/marked"
import { parseMarkdown } from "./markdown"

const prime = String.raw`x_i'=\operatorname{clip}(x_i+\sigma u,\ 0,\ 2+k)`

for (const mode of ["desktop", "web"] as const) {
  describe(`${mode} Markdown math`, () => {
    const parser = createMarkdownParser(mode === "desktop" ? async (markdown) => parseMarkdown(markdown) : undefined)

    test("highlights fenced code without requiring a DOM", async () => {
      const html = await parser.parse("```js\nconst answer = 42\n```")
      expect(html).toContain("<pre")
      expect(html).toContain("<span")
      expect(html.replace(/<[^>]*>/g, "")).toContain("const answer = 42")
      expect(html).not.toContain("katex")
    }, 20_000)

    for (const [name, wrap, display] of [
      ["dollar inline", (math: string) => `$${math}$`, false],
      ["dollar display", (math: string) => `$$\n${math}\n$$`, true],
      ["LaTeX inline", (math: string) => `\\(${math}\\)`, false],
      ["LaTeX display", (math: string) => `\\[\n${math}\n\\]`, true],
    ] as const) {
      for (const encoded of [false, true]) {
        test(`${name} preserves ${encoded ? "entity-encoded" : "raw"} primes`, async () => {
          const html = await parser.parse(wrap(encoded ? prime.replaceAll("'", "&#39;") : prime))
          expect(html).toContain(
            `<annotation encoding="application/x-tex">${prime.replaceAll("'", "&#x27;")}</annotation>`,
          )
          expect(html.match(/<annotation encoding="application\/x-tex">/g)).toHaveLength(1)
          expect(html).not.toContain("katex-error")
          expect(html.includes('class="katex-display"')).toBe(display)
        })
      }
    }

    test.each([
      [String.raw`\{x\}`, String.raw`\{x\}`],
      ["x^{*}+y^{*}", "x^{*}+y^{*}"],
      ["x < y > z", "x &lt; y &gt; z"],
      ["x &lt; y &gt; z", "x &lt; y &gt; z"],
      [String.raw`\begin{aligned}x&=1\\y&=2\end{aligned}`, String.raw`\begin{aligned}x&amp;=1\\y&amp;=2\end{aligned}`],
      [
        String.raw`\begin{aligned}x&amp;=1\\y&amp;=2\end{aligned}`,
        String.raw`\begin{aligned}x&amp;=1\\y&amp;=2\end{aligned}`,
      ],
    ])("preserves TeX punctuation in %s", async (math, annotation) => {
      const html = await parser.parse(`$$\n${math}\n$$`)
      expect(html).toContain(`<annotation encoding="application/x-tex">${annotation}</annotation>`)
      expect(html).not.toContain("katex-error")
    })

    test("keeps math delimiters literal in code alongside rendered math", async () => {
      const code = String.raw`$x^{*}$ $$y$$ \(z\) \[w\] &#39;`
      const html = await parser.parse([`$${prime}$`, "", `\`${code}\``, "", "```text", code, "```"].join("\n"))
      expect(html).toContain(`<code>${code.replaceAll("&", "&amp;")}</code>`)
      expect(
        html
          .match(/<pre[\s\S]*?<\/pre>/)?.[0]
          .replace(/<[^>]*>/g, "")
          .trim(),
      ).toBe(code.replaceAll("&", "&#x26;"))
      expect(html.match(/<annotation encoding="application\/x-tex">/g)).toHaveLength(1)
      expect(html).not.toContain("katex-error")
    })

    test("does not rewrite dollar signs in HTML attributes", async () => {
      const tag = '<span title="$x^{*}+y^{*}$" data-price="$5">ordinary text</span>'
      expect(await parser.parse(tag)).toBe(`<p>${tag}</p>\n`)
      const html = await parser.parse(`${tag}\n\n$z$`)
      expect(html).toContain(tag)
      expect(html.match(/<annotation encoding="application\/x-tex">/g)).toHaveLength(1)
    })

    test("leaves undelimited TeX as ordinary text", async () => {
      const html = await parser.parse(prime)
      expect(html).not.toContain("katex")
      expect(html).toContain("x_i&#39;")
      expect(html).toContain("clip")
      expect(html).toContain("2+k")
    })

    test("does not decode entities globally into HTML", async () => {
      const html = await parser.parse("&lt;img src=x onerror=alert(1)&gt; &amp;#39;\n\n$x$")
      expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; &amp;#39;")
      expect(html).not.toContain("<img")
    })

    test("completed streaming input matches a fresh complete parse", async () => {
      const markdown = `Result: \\(${prime}\\).\n\n\\[\nx^{*}+y^{*}\n\\]`
      for (const end of [1, 12, 24, markdown.indexOf("\\["), markdown.length - 1]) {
        await parser.parse(markdown.slice(0, end))
      }
      const html = await parser.parse(markdown)
      const fresh = createMarkdownParser(mode === "desktop" ? async (input) => parseMarkdown(input) : undefined)
      expect(html).toBe(await fresh.parse(markdown))
      expect(html.match(/<annotation encoding="application\/x-tex">/g)).toHaveLength(2)
      expect(html).toContain(`<annotation encoding="application/x-tex">${prime.replaceAll("'", "&#x27;")}</annotation>`)
      expect(html).not.toContain("katex-error")
    })
  })
}

test("ordinary Markdown delegates to the real desktop native parser", async () => {
  const calls: string[] = []
  const parser = createMarkdownParser(async (markdown) => {
    calls.push(markdown)
    return parseMarkdown(markdown)
  })
  const markdown = "# Heading\n\n**bold** and [link](https://example.com)\n\n- one\n- two"
  expect(await parser.parse(markdown)).toBe(await parseMarkdown(markdown))
  expect(calls).toEqual([markdown])
  await parser.parse(`$${prime}$`)
  await parser.parse(String.raw`\(x\)`)
  expect(calls).toEqual([markdown])
})
