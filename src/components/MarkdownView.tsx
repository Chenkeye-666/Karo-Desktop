import { useMemo } from 'react'
import katex from 'katex'
import { marked, Renderer } from 'marked'

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function isSafeHref(href: string | null | undefined): boolean {
  if (!href) return false
  const cleaned = href.trim().replace(/[\u0000-\u0020]+/g, '')
  return /^(https?:|mailto:|#)/i.test(cleaned)
}

function buildSafeRenderer(): Renderer {
  const renderer = new Renderer()
  renderer.link = function ({ href, title, tokens }) {
    const label = this.parser.parseInline(tokens)
    if (!isSafeHref(href)) {
      return `<span>${label}</span>`
    }
    const safeHref = escapeHtml(href!.trim())
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
    return `<a href="${safeHref}"${titleAttr} target="_blank" rel="noopener noreferrer">${label}</a>`
  }
  renderer.image = function ({ href, title, text }) {
    if (!href || !/^https?:\/\//i.test(href.trim())) {
      return `<span>${escapeHtml(text || '')}</span>`
    }
    const safeHref = escapeHtml(href.trim())
    const altAttr = escapeHtml(text || '')
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
    return `<img src="${safeHref}" alt="${altAttr}"${titleAttr} style="max-width:100%;border-radius:8px;" />`
  }
  return renderer
}

const SAFE_RENDERER = buildSafeRenderer()

function renderMarkdownWithMath(source: string): string {
  if (!source) return ''

  // 使用每次渲染唯一的随机 token 前缀，彻底避免正文碰撞注入占位符
  const nonce = `KSLOT_${Math.random().toString(36).slice(2, 10)}_`
  const slots: string[] = []
  const putSlot = (html: string) => {
    const idx = slots.length
    slots.push(html)
    return `${nonce}${idx}_END`
  }

  // 1. 保护围栏代码块，避免内部 $ 或 HTML 被误解析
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

  // 4. 渲染行内公式 \(...\) 与 $...$（排除货币价格如 "$100 到 $200"：首尾不能有空格且不能以数字+中文开头）
  text = text.replace(/\\\((.+?)\\\)/g, (_m, expr: string) => {
    const rendered = katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false })
    return putSlot(rendered)
  })
  text = text.replace(/(?<!\\)\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g, (full, expr: string) => {
    const trimmed = expr.trim()
    if (/^\d[\d,.]*(?:\s*[\u4e00-\u9fa5].*)?$/.test(trimmed)) {
      return full
    }
    const rendered = katex.renderToString(trimmed, { displayMode: false, throwOnError: false })
    return putSlot(rendered)
  })

  // 5. 转义原始 HTML 防止原始标签 XSS，再交由安全 Renderer 渲染 Markdown
  const safeMd = escapeHtml(text)
  let html = marked.parse(safeMd, {
    async: false,
    breaks: true,
    gfm: true,
    renderer: SAFE_RENDERER,
  }) as string

  // 6. 还原占位块
  const slotRe = new RegExp(`${nonce}(\\d+)_END`, 'g')
  html = html.replace(slotRe, (_m, idxStr: string) => slots[Number(idxStr)] ?? '')
  return html
}

export function MarkdownView({ content, className = '' }: { content: string; className?: string }) {
  const html = useMemo(() => renderMarkdownWithMath(content), [content])
  return <div className={`markdown-body ${className}`} dangerouslySetInnerHTML={{ __html: html }} />
}
