import { AlertCircle, CheckCircle2, Info } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import 'sonner/dist/styles.css'
import { isDarkAppTheme } from '../constants/themes'

export type ToastKind = 'info' | 'success' | 'error'

export interface ToastMessage {
  id: number
  text: string
  type: ToastKind
}

export function notifyToast(text: string, type: ToastKind = 'info') {
  if (!text) return
  if (type === 'success') {
    toast.success(text, { duration: 3200 })
  } else if (type === 'error') {
    toast.error(text, { duration: 4200 })
  } else {
    toast.info(text, { duration: 3200 })
  }
}

export function AppToaster({ theme }: { theme: string }) {
  const mode = isDarkAppTheme(theme) ? 'dark' : 'light'
  return (
    <Toaster
      theme={mode}
      position="bottom-right"
      visibleToasts={4}
      gap={8}
      offset={20}
      expand={false}
      toastOptions={{
        classNames: {
          toast: 'xingye-sonner-toast',
          title: 'xingye-sonner-title',
          description: 'xingye-sonner-desc',
          success: 'xingye-sonner-success',
          error: 'xingye-sonner-error',
          info: 'xingye-sonner-info',
        },
      }}
      icons={{
        success: <CheckCircle2 size={16} color="var(--teal)" />,
        error: <AlertCircle size={16} color="var(--danger)" />,
        info: <Info size={16} color="var(--accent)" />,
      }}
    />
  )
}
