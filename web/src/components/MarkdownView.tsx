import React from 'react'

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g)
  return tokens.map((tok, idx) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return <strong key={idx} className="font-semibold text-[var(--text-primary)]">{tok.slice(2, -2)}</strong>
    }
    if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      return <em key={idx}>{tok.slice(1, -1)}</em>
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code key={idx} className="rounded bg-[var(--bg-muted)] px-1.5 py-0.5 text-xs font-mono">
          {tok.slice(1, -1)}
        </code>
      )
    }
    return <React.Fragment key={idx}>{tok}</React.Fragment>
  })
}

export default function MarkdownView({ content, className = '' }: { content: string; className?: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const blocks: React.ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i].trimEnd()
    if (!line.trim()) {
      i++
      continue
    }
    if (line.trim() === '---' || line.trim() === '***') {
      blocks.push(<hr key={i} className="my-3 border-[var(--border-color)]" />)
      i++
      continue
    }
    if (line.startsWith('### ')) {
      blocks.push(<h4 key={i} className="mt-3 mb-1 text-base font-semibold text-[var(--text-primary)]">{renderInline(line.slice(4))}</h4>)
      i++
      continue
    }
    if (line.startsWith('## ')) {
      blocks.push(<h3 key={i} className="mt-4 mb-1.5 text-lg font-bold text-[var(--text-primary)]">{renderInline(line.slice(3))}</h3>)
      i++
      continue
    }
    if (line.startsWith('# ')) {
      blocks.push(<h2 key={i} className="mt-4 mb-2 text-xl font-bold text-[var(--text-primary)]">{renderInline(line.slice(2))}</h2>)
      i++
      continue
    }

    // Markdown table
    if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('---')) {
      const headers = line.split('|').map((c) => c.trim()).filter(Boolean)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].includes('|')) {
        rows.push(lines[i].split('|').map((c) => c.trim()).filter(Boolean))
        i++
      }
      blocks.push(
        <div key={`tbl-${i}`} className="my-3 overflow-x-auto rounded-xl border border-[var(--border-color)]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-sage)] text-[var(--text-primary)]">
              <tr>{headers.map((h, hi) => <th key={hi} className="px-3 py-2 font-semibold">{renderInline(h)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="border-t border-[var(--border-color)]">
                  {r.map((c, ci) => <td key={ci} className="px-3 py-2">{renderInline(c)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    // Bullet list
    if (/^[-*•]\s+/.test(line.trimStart())) {
      const items: string[] = []
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trimStart())) {
        items.push(lines[i].trimStart().replace(/^[-*•]\s+/, ''))
        i++
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 list-disc space-y-1 pl-5 text-sm text-[var(--text-primary)]">
          {items.map((it, idx) => <li key={idx}>{renderInline(it)}</li>)}
        </ul>,
      )
      continue
    }

    // Numbered list
    if (/^\d+\.\s+/.test(line.trimStart())) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trimStart())) {
        items.push(lines[i].trimStart().replace(/^\d+\.\s+/, ''))
        i++
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-2 list-decimal space-y-1 pl-5 text-sm text-[var(--text-primary)]">
          {items.map((it, idx) => <li key={idx}>{renderInline(it)}</li>)}
        </ol>,
      )
      continue
    }

    blocks.push(
      <p key={i} className="my-1.5 text-sm leading-relaxed text-[var(--text-primary)]">
        {renderInline(line)}
      </p>,
    )
    i++
  }

  return <div className={className}>{blocks}</div>
}
