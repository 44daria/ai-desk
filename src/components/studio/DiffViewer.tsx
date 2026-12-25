import { useMemo, useState } from 'react'
import { Check, Copy, Columns2, AlignJustify } from 'lucide-react'

interface DiffRow {
  type: 'header' | 'hunk' | 'context' | 'add' | 'del'
  oldNum: number | null
  newNum: number | null
  text: string
}

interface SplitRow {
  kind: 'header' | 'hunk' | 'pair'
  headerText?: string
  leftNum?: number | null
  leftText?: string
  leftType?: 'context' | 'del' | 'empty'
  rightNum?: number | null
  rightText?: string
  rightType?: 'context' | 'add' | 'empty'
}

function parseUnifiedDiff(patch: string): {
  rows: DiffRow[]
  splitRows: SplitRow[]
  added: number
  removed: number
} {
  const lines = patch.split(/\r?\n/)
  const rows: DiffRow[] = []
  let oldLine = 0
  let newLine = 0
  let added = 0
  let removed = 0

  for (const line of lines) {
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file') ||
      line.startsWith('deleted file')
    ) {
      rows.push({ type: 'header', oldNum: null, newNum: null, text: line })
      continue
    }
    const hunkMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (hunkMatch) {
      oldLine = Number(hunkMatch[1])
      newLine = Number(hunkMatch[2])
      rows.push({ type: 'hunk', oldNum: null, newNum: null, text: line })
      continue
    }
    if (line.startsWith('+')) {
      added++
      rows.push({ type: 'add', oldNum: null, newNum: newLine++, text: line.slice(1) })
    } else if (line.startsWith('-')) {
      removed++
      rows.push({ type: 'del', oldNum: oldLine++, newNum: null, text: line.slice(1) })
    } else if (line.startsWith(' ') || line === '') {
      rows.push({
        type: 'context',
        oldNum: oldLine > 0 ? oldLine++ : null,
        newNum: newLine > 0 ? newLine++ : null,
        text: line.startsWith(' ') ? line.slice(1) : line,
      })
    } else {
      rows.push({ type: 'header', oldNum: null, newNum: null, text: line })
    }
  }

  // 构建左右分栏对比行（把连续的删除块与新增块配对对齐）
  const splitRows: SplitRow[] = []
  let i = 0
  while (i < rows.length) {
    const r = rows[i]
    if (r.type === 'header' || r.type === 'hunk') {
      splitRows.push({ kind: r.type, headerText: r.text })
      i++
      continue
    }
    if (r.type === 'context') {
      splitRows.push({
        kind: 'pair',
        leftNum: r.oldNum,
        leftText: r.text,
        leftType: 'context',
        rightNum: r.newNum,
        rightText: r.text,
        rightType: 'context',
      })
      i++
      continue
    }
    const dels: DiffRow[] = []
    const adds: DiffRow[] = []
    while (i < rows.length && rows[i].type === 'del') {
      dels.push(rows[i++])
    }
    while (i < rows.length && rows[i].type === 'add') {
      adds.push(rows[i++])
    }
    const maxLen = Math.max(dels.length, adds.length)
    for (let k = 0; k < maxLen; k++) {
      const d = dels[k]
      const a = adds[k]
      splitRows.push({
        kind: 'pair',
        leftNum: d ? d.oldNum : null,
        leftText: d ? d.text : '',
        leftType: d ? 'del' : 'empty',
        rightNum: a ? a.newNum : null,
        rightText: a ? a.text : '',
        rightType: a ? 'add' : 'empty',
      })
    }
  }

  return { rows, splitRows, added, removed }
}

interface DiffViewerProps {
  patch: string
  maxHeightClass?: string
}

/**
 * 专业代码 Diff 审阅器：支持「统一视图」与「左右分栏对比」切换 + 真实旧/新行号
 */
export function DiffViewer({
  patch,
  maxHeightClass = 'max-h-[420px]',
}: DiffViewerProps) {
  const [viewMode, setViewMode] = useState<'unified' | 'split'>('unified')
  const [copied, setCopied] = useState(false)
  const [showAll, setShowAll] = useState(false)

  const parsed = useMemo(() => parseUnifiedDiff(patch), [patch])
  const limit = showAll ? Infinity : 320

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(patch)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      // ignore
    }
  }

  if (!patch.trim()) {
    return (
      <div className="rounded-xl border border-stone-200/80 bg-white p-4 text-center text-xs text-stone-400 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-500">
        当前无文本差异
      </div>
    )
  }

  const totalLines = viewMode === 'unified' ? parsed.rows.length : parsed.splitRows.length
  const isCapped = !showAll && totalLines > limit

  return (
    <div className="overflow-hidden rounded-xl border border-stone-200/90 bg-white dark:border-zinc-800 dark:bg-[#0D0D10]">
      {/* 头部统计 + 视图切换 + 复制 */}
      <div className="flex items-center justify-between border-b border-stone-200/70 bg-stone-50/80 px-2.5 py-1.5 text-[11px] dark:border-zinc-800 dark:bg-zinc-900/80">
        <div className="flex items-center gap-2 font-mono">
          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
            +{parsed.added}
          </span>
          <span className="font-semibold text-rose-600 dark:text-rose-400">
            -{parsed.removed}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <div className="inline-flex rounded-lg border border-stone-200/80 bg-white p-0.5 dark:border-zinc-700 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => setViewMode('unified')}
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                viewMode === 'unified'
                  ? 'bg-stone-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                  : 'text-stone-500 hover:text-stone-800 dark:text-zinc-400'
              }`}
            >
              <AlignJustify className="h-3 w-3" />
              统一
            </button>
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                viewMode === 'split'
                  ? 'bg-stone-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                  : 'text-stone-500 hover:text-stone-800 dark:text-zinc-400'
              }`}
            >
              <Columns2 className="h-3 w-3" />
              分栏
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-stone-500 transition hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-500" />
                已复制
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                复制
              </>
            )}
          </button>
        </div>
      </div>

      {/* Diff 主体 */}
      <div className={`overflow-auto font-mono text-[11.5px] leading-5 ${maxHeightClass}`}>
        {viewMode === 'unified' ? (
          <table className="w-full border-collapse">
            <tbody>
              {parsed.rows.slice(0, limit).map((row, idx) => {
                if (row.type === 'header') {
                  return (
                    <tr key={idx} className="bg-stone-100/80 text-stone-500 dark:bg-zinc-900/90 dark:text-zinc-400">
                      <td colSpan={3} className="px-2.5 py-0.5 text-[10.5px] font-semibold">
                        {row.text}
                      </td>
                    </tr>
                  )
                }
                if (row.type === 'hunk') {
                  return (
                    <tr key={idx} className="bg-indigo-50/70 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                      <td colSpan={3} className="px-2.5 py-0.5 text-[10.5px]">
                        {row.text}
                      </td>
                    </tr>
                  )
                }
                const rowBg =
                  row.type === 'add'
                    ? 'bg-emerald-50/80 text-emerald-900 dark:bg-emerald-500/12 dark:text-emerald-200'
                    : row.type === 'del'
                      ? 'bg-rose-50/80 text-rose-900 dark:bg-rose-500/12 dark:text-rose-200'
                      : 'text-stone-700 dark:text-zinc-300'

                return (
                  <tr key={idx} className={rowBg}>
                    <td className="w-9 select-none border-r border-stone-200/50 px-1.5 text-right text-[10px] text-stone-400 dark:border-zinc-800 dark:text-zinc-600">
                      {row.oldNum ?? ''}
                    </td>
                    <td className="w-9 select-none border-r border-stone-200/50 px-1.5 text-right text-[10px] text-stone-400 dark:border-zinc-800 dark:text-zinc-600">
                      {row.newNum ?? ''}
                    </td>
                    <td className="whitespace-pre px-2">
                      <span className="mr-1.5 inline-block w-2 select-none opacity-65">
                        {row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' '}
                      </span>
                      {row.text}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full table-fixed border-collapse">
            <tbody>
              {parsed.splitRows.slice(0, limit).map((row, idx) => {
                if (row.kind === 'header' || row.kind === 'hunk') {
                  return (
                    <tr
                      key={idx}
                      className={
                        row.kind === 'hunk'
                          ? 'bg-indigo-50/70 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                          : 'bg-stone-100/80 text-stone-500 dark:bg-zinc-900 dark:text-zinc-400'
                      }
                    >
                      <td colSpan={4} className="truncate px-2.5 py-0.5 text-[10.5px]">
                        {row.headerText}
                      </td>
                    </tr>
                  )
                }

                const leftBg =
                  row.leftType === 'del'
                    ? 'bg-rose-50/80 text-rose-900 dark:bg-rose-500/12 dark:text-rose-200'
                    : row.leftType === 'empty'
                      ? 'bg-stone-50/70 dark:bg-zinc-900/40'
                      : 'text-stone-700 dark:text-zinc-300'
                const rightBg =
                  row.rightType === 'add'
                    ? 'bg-emerald-50/80 text-emerald-900 dark:bg-emerald-500/12 dark:text-emerald-200'
                    : row.rightType === 'empty'
                      ? 'bg-stone-50/70 dark:bg-zinc-900/40'
                      : 'text-stone-700 dark:text-zinc-300'

                return (
                  <tr key={idx}>
                    <td
                      className={`w-8 select-none border-r border-stone-200/50 px-1 text-right text-[10px] text-stone-400 dark:border-zinc-800 dark:text-zinc-600 ${leftBg}`}
                    >
                      {row.leftNum ?? ''}
                    </td>
                    <td
                      className={`w-1/2 overflow-hidden border-r border-stone-200/70 px-1.5 whitespace-pre-wrap break-all dark:border-zinc-800 ${leftBg}`}
                    >
                      {row.leftText}
                    </td>
                    <td
                      className={`w-8 select-none border-r border-stone-200/50 px-1 text-right text-[10px] text-stone-400 dark:border-zinc-800 dark:text-zinc-600 ${rightBg}`}
                    >
                      {row.rightNum ?? ''}
                    </td>
                    <td
                      className={`w-1/2 overflow-hidden px-1.5 whitespace-pre-wrap break-all ${rightBg}`}
                    >
                      {row.rightText}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}

        {isCapped && (
          <div className="border-t border-stone-200/70 bg-stone-50/90 p-2 text-center dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="rounded-lg border border-stone-200 bg-white px-3 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
            >
              展开全部 {totalLines} 行差异
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
