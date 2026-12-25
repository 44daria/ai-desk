import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

export interface InputDialogModalProps {
  open: boolean
  title: string
  description?: string
  placeholder?: string
  initialValue?: string
  confirmLabel?: string
  cancelLabel?: string
  allowEmpty?: boolean
  onConfirm: (value: string) => void
  onCancel: () => void
}

/**
 * Electron 安全的可复用输入弹窗（彻底替代 Electron 不支持的 window.prompt）：
 * - 支持浅色 / 深色模式，Apple / Codex 桌面级质感
 * - 打开自动聚焦并全选输入内容，支持 Enter 确认、Esc 取消、点击蒙层取消
 * - 自动兼容中文输入法（IME composition 期间按 Enter 不误提交）
 */
export function InputDialogModal({
  open,
  title,
  description,
  placeholder,
  initialValue = '',
  confirmLabel = '确定',
  cancelLabel = '取消',
  allowEmpty = false,
  onConfirm,
  onCancel,
}: InputDialogModalProps) {
  const titleId = useId()
  const descId = useId()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [value, setValue] = useState(initialValue)

  useEffect(() => {
    if (!open) return
    setValue(initialValue)
    const rafId = window.requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.select()
    })
    return () => window.cancelAnimationFrame(rafId)
  }, [open, initialValue])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, onCancel])

  if (!open || typeof document === 'undefined') return null

  const trimmed = value.trim()
  const canConfirm = allowEmpty || trimmed.length > 0

  const handleSubmit = () => {
    if (!canConfirm) return
    onConfirm(trimmed)
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onCancel()
        }
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px] select-text"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-2xl dark:border-zinc-700/90 dark:bg-zinc-900">
        {/* 头部标题栏 */}
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-2">
          <div className="min-w-0">
            <h3
              id={titleId}
              className="text-[14.5px] font-semibold tracking-tight text-stone-900 dark:text-zinc-100"
            >
              {title}
            </h3>
            {description && (
              <p
                id={descId}
                className="mt-1 text-xs leading-relaxed text-stone-500 dark:text-zinc-400"
              >
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="关闭弹窗"
            className="shrink-0 rounded-lg p-1 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 输入区 */}
        <div className="px-5 py-2.5">
          <div className="relative flex items-center">
            <input
              ref={inputRef}
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  handleSubmit()
                }
              }}
              placeholder={placeholder}
              className="w-full rounded-xl border border-stone-300/90 bg-stone-50/70 py-2 pr-8 pl-3 text-[13.5px] text-stone-900 transition outline-none placeholder:text-stone-400 focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-zinc-700 dark:bg-zinc-950/80 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-400 dark:focus:bg-zinc-950 dark:focus:ring-indigo-400/20"
            />
            {allowEmpty && value.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setValue('')
                  inputRef.current?.focus()
                }}
                title="清空内容"
                className="absolute right-2 rounded-md p-0.5 text-stone-400 transition hover:bg-stone-200/70 hover:text-stone-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* 底部操作栏 */}
        <div className="flex items-center justify-between gap-2 border-t border-stone-100 bg-stone-50/60 px-5 py-3 dark:border-zinc-800/80 dark:bg-zinc-950/40">
          <span className="text-[11px] text-stone-400 dark:text-zinc-500">
            Enter 确认 · Esc 取消
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-stone-200 bg-white px-3.5 py-1.5 text-xs font-medium text-stone-700 transition hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={!canConfirm}
              onClick={handleSubmit}
              className="rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white shadow-2xs transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
