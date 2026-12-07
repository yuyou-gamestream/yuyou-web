import { ref } from 'vue'

// One toast for the whole app.
//
// Pages do not draw their own error lines: a failure that matters lands here and
// takes its own time to disappear. The wording comes from whoever failed, so a
// business error from the gateway and a thrown network error look the same to the
// person reading it.

export interface Toast {
  id: number
  text: string
  kind: 'error' | 'info'
}

export const toast = ref<Toast | null>(null)

let timer: number | undefined

export function showToast(text: string, kind: 'error' | 'info' = 'error', ms = 5200) {
  toast.value = { id: Date.now(), text, kind }
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    toast.value = null
  }, ms)
}

/** The wording for a failed request: whatever the error says, or a fallback. */
export function toastError(err: unknown, fallback: string) {
  const message = (err as { message?: string } | null)?.message
  showToast(message || fallback)
}
