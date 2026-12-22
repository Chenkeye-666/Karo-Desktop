export interface ToastMessage {
  id: number
  text: string
  type: 'info' | 'success' | 'error'
}

export function ToastStack({ items }: { items: ToastMessage[] }) {
  if (!items.length) return null
  return (
    <div className="toast-stack">
      {items.map((item) => (
        <div key={item.id} className={`toast-item ${item.type}`}>
          {item.text}
        </div>
      ))}
    </div>
  )
}
