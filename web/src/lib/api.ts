export const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

export interface ApiErrorBody {
  code: string
  message: string
  retryable: boolean
  request_id: string
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {},
): Promise<T> {
  const headers = new Headers(options.headers || {})
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`)
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  })
  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`
    try {
      const body = (await res.json()) as ApiErrorBody
      if (body?.message) errMsg = `${body.code}: ${body.message}`
    } catch {
      // ignore json parse failure
    }
    throw new Error(errMsg)
  }
  return (await res.json()) as T
}
