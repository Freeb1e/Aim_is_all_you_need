import type { Job, Library, Report, Scope, Summary, Edit } from './types'

async function message(response: Response) {
  const data = await response.json().catch(() => null)
  return typeof data?.detail === 'string' ? data.detail : '请求失败 · ' + response.status
}
export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) throw new Error(await message(response))
  return response.json()
}
export function send<T>(url: string, data: unknown, method = 'PUT') {
  return request<T>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
}
export async function waitJob(job: Job, onJob: (j: Job) => void = () => {}): Promise<Job> {
  for (;;) {
    onJob(job)
    if (job.state === 'done') return job
    if (job.state === 'error' || job.state === 'cancelled') throw new Error(job.message)
    await new Promise((resolve) => setTimeout(resolve, 320))
    job = await request<Job>('/api/jobs/' + job.id)
  }
}
export const listLibrary = () => request<Library>('/api/library')
export const cancelJob = (job: Job) => request<Job>('/api/jobs/' + job.id, { method: 'DELETE' })
export function reportUrl(scope: Scope, type = 'report') {
  return (
    '/api/' +
    type +
    '/' +
    scope.mid +
    '/' +
    scope.pid +
    '?aspect=' +
    encodeURIComponent(scope.aspect) +
    (scope.ignoreMap ? '&ignore_map=true' : '')
  )
}
export async function loadReport(s: Scope, onJob?: (j: Job) => void): Promise<Report> {
  const url = reportUrl(s)
  let response = await fetch(url)
  if (response.status === 202) {
    const job = await request<Job>(url, { method: 'POST' })
    await waitJob(job, onJob)
    response = await fetch(url)
  }
  if (!response.ok || response.status === 202) throw new Error(await message(response))
  return response.json()
}
export function submitReview(s: Scope, id: string, revision: number, data: Edit | null, number?: number) {
  return send<Job>('/api/review/' + s.mid + '/' + s.pid + '/' + id + '?aspect=' + encodeURIComponent(s.aspect), {
    revision,
    data,
    number,
  })
}
export function historyFor(s: Scope) {
  return request<{ mid: string; summary: Summary | null }[]>(
    '/api/history/' + s.pid + '?aspect=' + encodeURIComponent(s.aspect) + (s.ignoreMap ? '&ignore_map=true' : ''),
  )
}
export function postDemo(
  file: File,
  source: string,
  force: boolean,
  onProgress: (n: number) => void,
  signal: AbortSignal,
) {
  return new Promise<Job>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const query = new URLSearchParams({
      filename: file.name,
      modified: String(file.lastModified),
      source,
      force: String(force),
    })
    xhr.open('POST', '/api/import?' + query)
    xhr.responseType = 'json'
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onerror = () => reject(new Error('本地服务连接中断，请重新启动'))
    xhr.onabort = () => reject(new Error('已取消'))
    signal.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve(xhr.response)
        : reject(new Error(xhr.response?.detail || '无法导入'))
    xhr.send(file)
  })
}
