import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import {
  buildSelectableSubjects,
  MAX_SUBJECT_LENGTH,
} from '../constants/subjects'

const CREATE_OPTION_VALUE = '__xingye_create_custom_subject__'

interface SubjectSelectProps {
  subjects: readonly string[]
  value: string
  onChange: (next: string) => void
  onAddSubject?: (rawName: string) => string | null
  includeAllOption?: boolean
  allLabel?: string
  extraSubjects?: ReadonlyArray<string | null | undefined>
  width?: number | string
  compact?: boolean
}

export function SubjectSelect({
  subjects,
  value,
  onChange,
  onAddSubject,
  includeAllOption = false,
  allLabel = '全部科目',
  extraSubjects,
  width = 128,
  compact = false,
}: SubjectSelectProps) {
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  const options = useMemo(
    () => buildSelectableSubjects(subjects, [value || undefined, ...(extraSubjects || [])]),
    [subjects, value, extraSubjects]
  )

  useEffect(() => {
    if (creating) {
      inputRef.current?.focus()
    }
  }, [creating])

  function handleConfirm() {
    if (!onAddSubject) {
      setCreating(false)
      return
    }
    const created = onAddSubject(draft)
    if (created) {
      onChange(created)
      setDraft('')
      setCreating(false)
    } else {
      inputRef.current?.focus()
    }
  }

  if (creating) {
    return (
      <form
        className="subject-inline-create"
        style={{ width: typeof width === 'number' ? Math.max(width, 168) : width }}
        onSubmit={(e) => {
          e.preventDefault()
          handleConfirm()
        }}
      >
        <input
          ref={inputRef}
          className="input subject-inline-input"
          value={draft}
          maxLength={MAX_SUBJECT_LENGTH}
          placeholder="输入新科目…"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setCreating(false)
              setDraft('')
            }
          }}
        />
        <button
          type="submit"
          className="subject-chip-action confirm"
          title="添加并选中"
          onMouseDown={(e) => e.preventDefault()}
        >
          <Check size={12} />
        </button>
        <button
          type="button"
          className="subject-chip-action"
          title="取消"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setCreating(false)
            setDraft('')
          }}
        >
          <X size={12} />
        </button>
      </form>
    )
  }

  return (
    <select
      className="select"
      style={{
        width,
        ...(compact ? { padding: '4px 8px', fontSize: 12 } : {}),
      }}
      value={value}
      onChange={(e) => {
        const next = e.target.value
        if (next === CREATE_OPTION_VALUE) {
          setCreating(true)
          setDraft('')
          return
        }
        onChange(next)
      }}
    >
      {includeAllOption && <option value="">{allLabel}</option>}
      {options.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
      {onAddSubject && <option value={CREATE_OPTION_VALUE}>＋ 新建科目…</option>}
    </select>
  )
}
