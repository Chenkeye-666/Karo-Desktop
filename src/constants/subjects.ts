export const SUBJECTS = [
  '未分类',
  '数学',
  '英语',
  '政治',
  '专业课',
  '物理',
  '化学',
  '编程',
  '其他',
] as const

export type SubjectTag = (typeof SUBJECTS)[number]

export const SUBJECT_COLORS: Record<string, string> = {
  未分类: '#8b8ea8',
  数学: '#7c6ff7',
  英语: '#38bdf8',
  政治: '#f472b6',
  专业课: '#fbbf24',
  物理: '#34d399',
  化学: '#fb923c',
  编程: '#a78bfa',
  其他: '#94a3b8',
}
