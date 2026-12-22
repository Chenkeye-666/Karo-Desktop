import { useMemo } from 'react'
import katex from 'katex'
import { marked } from 'marked'

marked.setOptions({
  breaks: true,
  gfm: true,
})

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function renderMarkdownWithMath(source: string): string {
  if (!source) return ''

  const slots: string[] = []
  const putSlot = (html: string) => {
    const idx = slots.length
    slots.push(html)
    return `@@KARO_SLOT_${idx}@@`
  }

  // 1. 保护围栏代码块，避免内部 $ 被误当公式
  let text = source.replace(/```[\s\S]*?```/g, (block) => {
    const m = block.match(/^```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```$/)
    const code = m ? m[2] : block
    return putSlot(`<pre><code>${escapeHtml(code)}</code></pre>`)
  })

  // 2. 保护行内代码
  text = text.replace(/`[^`\n]+`/g, (inline) => {
    return putSlot(`<code>${escapeHtml(inline.slice(1, -1))}</code>`)
  })

  // 3. 渲染块级公式 $$...$$ 和 \[...\]
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
    const rendered = katex.renderToString(expr.trim(), { displayMode: true, throwOnError: false })
    return putSlot(`<div class="katex-block">${rendered}</div>`)
  })
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_m, expr: string) => {
    const rendered = katex.renderToString(expr.trim(), { displayMode: true, throwOnError: false })
    return putSlot(`<div class="katex-block">${rendered}</div>`)
  })

  // 4. 渲染行内公式 $...$ 与 \(...\)
  text = text.replace(/\\\((.+?)\\\)/g, (_m, expr: string) => {
    const rendered = katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false })
    return putSlot(rendered)
  })
  text = text.replace(/(?<!\\)\$([^$\n]+?)\$/g, (_m, expr: string) => {
    if (/^\d[\d,.]*$/.test(expr.trim())) return `$${expr}$`
    const rendered = katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false })
    return putSlot(rendered)
  })

  // 5. 转义原始 HTML 防 XSS，再用 marked 渲染 Markdown
  const safeMd = escapeHtml(text)
  let html = marked.parse(safeMd, { async: false }) as string

  // 6. 还原占位块
  html = html.replace(/@@KARO_SLOT_(\d+)@@/g, (_m, idxStr: string) => slots[Number(idxStr)] ?? '')
  return html
}

export function MarkdownView({ content, className = '' }: { content: string; className?: string }) {
  const html = useMemo(() => renderMarkdownWithMath(content), [content])
  return <div className={`markdown-body ${className}`} dangerouslySetInnerHTML={{ __html: html }} />
}
