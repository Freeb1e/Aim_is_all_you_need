import { useRef, useState } from 'react'
import { ArrowRight, FolderOpen, Search } from 'lucide-react'
import { cancelJob, postDemo, send, waitJob } from './api'
import { sourceNames } from './format'
import type { Job, Library } from './types'
import { Field, Modal, Progress, Warn } from './ui'
import './folder-import.css'

type Props = {
  back: () => void
  close: () => void
  refresh: () => Promise<Library>
  openLibrary: () => void
}

type Recording = { relative: string; size: number; modified: number; file?: File }
type Scan = { files: Recording[]; skipped: number; parallelism?: 1 | 2 }
type Result = { relative: string; status: '新增' | '重复' | '失败'; reason?: string }

function scanSelection(files: File[], recursive: boolean): Scan {
  const recordings: Recording[] = []
  let skipped = 0
  for (const file of files) {
    const path = file.webkitRelativePath || file.name
    const relative = path.slice(path.indexOf('/') + 1)
    if (!recursive && relative.includes('/')) continue
    if (!/\.dem$/i.test(file.name)) skipped++
    else recordings.push({ relative, size: file.size, modified: file.lastModified, file })
  }
  return { files: recordings, skipped, parallelism: 2 }
}

function fileSize(size: number) {
  return size >= 1024 ** 3 ? (size / 1024 ** 3).toFixed(2) + ' GiB' : (size / 1024 ** 2).toFixed(1) + ' MiB'
}

export function FolderImport({ back, close, refresh, openLibrary }: Props) {
  const [directory, setDirectory] = useState('')
  const [picked, setPicked] = useState<File[]>()
  const [recursive, setRecursive] = useState(true)
  const [source, setSource] = useState('auto')
  const [scan, setScan] = useState<Scan>()
  const [scanning, setScanning] = useState(false)
  const [results, setResults] = useState<Result[]>([])
  const [running, setRunning] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [active, setActive] = useState<[number, Job | null][]>([])
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const controller = useRef<AbortController | null>(null)

  function reset() {
    setScan(undefined)
    setResults([])
    setStopping(false)
    setError('')
  }

  async function scanFolder() {
    reset()
    setScanning(true)
    try {
      const preview = await send<Scan>(
        '/api/import/folder/scan',
        { directory: directory.trim(), recursive },
        'POST',
      )
      setScan(preview)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setScanning(false)
    }
  }

  async function run() {
    if (running || !scan?.files.length) return
    const queue = scan.files
    setRunning(true)
    setError('')
    const control = new AbortController()
    controller.current = control
    const limit = scan.parallelism === 2 ? 2 : 1
    const pending = new Set<Promise<void>>()
    const progress = new Map<number, Job | null>()
    const completed: Result[] = []

    function update(index: number, job: Job | null) {
      progress.set(index, job)
      setActive([...progress])
    }

    function finish(index: number, result?: Result) {
      progress.delete(index)
      setActive([...progress])
      if (result) {
        completed[index] = result
        setResults(completed.filter(Boolean))
      }
    }

    function fail(index: number, error: unknown) {
      const { relative } = queue[index]
      const reason = (error as Error).message
      finish(index, control.signal.aborted ? undefined : { relative, status: '失败', reason })
    }

    async function track(index: number, submitted: Job) {
      const { relative } = queue[index]
      const cancel = () => {
        void cancelJob(submitted).catch((e: Error) => setError(e.message))
      }
      // The batch may have been cancelled while this POST was in flight.
      if (control.signal.aborted) cancel()
      else control.signal.addEventListener('abort', cancel, { once: true })
      try {
        const done = await waitJob(submitted, (job) => update(index, job))
        finish(index, { relative, status: done.duplicate ? '重复' : '新增' })
      } catch (e) {
        fail(index, e)
      } finally {
        control.signal.removeEventListener('abort', cancel)
      }
    }

    // Submit in selection order, then let independent jobs finish in either order.
    for (const [index, item] of queue.entries()) {
      if (pending.size >= limit) await Promise.race(pending)
      if (control.signal.aborted) break
      const { file, relative, size, modified } = item
      const uploading = (fraction: number) =>
        update(index, { fraction, id: '', kind: 'upload', message: '传入本地分析服务', state: 'working' })
      update(index, null)
      try {
        if (size < 1024 || size > 2 * 1024 ** 3) throw new Error('文件过小或超过 2 GiB 上限')
        const submitted = file
          ? await postDemo(file, source, false, uploading, control.signal)
          : await send<Job>(
              '/api/import/folder',
              { directory: directory.trim(), relative, size, modified, source },
              'POST',
            )
        const task = track(index, submitted).finally(() => pending.delete(task))
        pending.add(task)
      } catch (e) {
        fail(index, e)
      }
    }
    await Promise.all(pending)
    controller.current = null
    try {
      await refresh()
    } catch (e) {
      setError('刷新 Demo 库失败 · ' + (e as Error).message)
    } finally {
      setRunning(false)
    }
  }

  const count = (status: Result['status']) => results.filter((row) => row.status === status).length
  const total = scan?.files.length ?? 0
  const finished = !running && (stopping || !!results.length)
  return (
    <Modal wide title="目录批量导入" close={close} locked={scanning || running}>
      <div className="form-stack folder-import">
        {error && <Warn>{error}</Warn>}
        {!running && !finished && (
          <>
            <input
              hidden
              type="file"
              multiple
              ref={(el) => {
                input.current = el
                if (el) el.webkitdirectory = true
              }}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? [])
                e.target.value = ''
                if (!files.length) return
                reset()
                setPicked(files)
                setDirectory(files[0].webkitRelativePath.split('/')[0])
                setScan(scanSelection(files, recursive))
              }}
            />
            <div className="row wrap spread">
              <label htmlFor="import-path">目录路径</label>
              <button className="text-btn" disabled={scanning} onClick={() => input.current?.click()}>
                <FolderOpen size={16} />
                选择目录
              </button>
            </div>
            <div className="row folder-path">
              <input
                id="import-path"
                value={directory}
                placeholder="PRODEMO 或 D:\CS2\Demos"
                disabled={scanning}
                onChange={(e) => {
                  reset()
                  setPicked(undefined)
                  setDirectory(e.target.value)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !picked && directory.trim()) void scanFolder()
                }}
              />
              {!picked && (
                <button className="secondary" disabled={scanning || !directory.trim()} onClick={scanFolder}>
                  <Search />
                  {scanning ? '扫描中…' : '扫描目录'}
                </button>
              )}
            </div>
            <div className="row wrap spread">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={recursive}
                  disabled={scanning}
                  onChange={(e) => {
                    reset()
                    setRecursive(e.target.checked)
                    if (picked) setScan(scanSelection(picked, e.target.checked))
                  }}
                />
                包含子目录
              </label>
              <Field label="录像来源" value={source} options={Object.entries(sourceNames)} onChange={setSource} />
            </div>
            <p className="fine">
              支持项目内目录和本机绝对路径，仅读取已解压的 .dem。自动按内容去重，已有比赛保留来源和标注。
            </p>
            {scan && (
              <div>
                <div className="row wrap spread">
                  <b>
                    {total} 份 Demo · {fileSize(scan.files.reduce((n, f) => n + f.size, 0))}
                  </b>
                  <span className="fine">已忽略 {scan.skipped} 个文件</span>
                </div>
                {total ? (
                  <ul className="folder-list" aria-label="待导入录像">
                    {scan.files.map((item) => (
                      <li key={item.relative}>
                        <span>{item.relative}</span>
                        <small>{fileSize(item.size)}</small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="fine">当前目录没有 .dem 文件。若有压缩包，请先解压。</p>
                )}
              </div>
            )}
          </>
        )}
        {running &&
          active.map(([index, job]) => (
            <div key={index}>
              <b className="folder-current">
                {index + 1} / {total} · {scan?.files[index]?.relative}
              </b>
              <Progress job={job} locked />
            </div>
          ))}
        {running && !active.length && <b className="folder-current">正在刷新 Demo 库</b>}
        {(finished || running) && (
          <div>
            <div className="row spread wrap" role="status">
              <b>{running ? '正在导入' : stopping ? '已取消' : '导入完成'}</b>
              <span>
                新增 {count('新增')} · 重复 {count('重复')} · 失败 {count('失败')}
              </span>
            </div>
            {finished && stopping && (
              <p className="fine">
                已处理 {results.length} / {total} 份，已入库的录像会保留。
              </p>
            )}
            {finished && results.length > 0 && (
              <ul className="folder-list" aria-label="导入明细">
                {results.map((row) => (
                  <li key={row.relative}>
                    <span>
                      {row.relative}
                      {row.reason && <small>{row.reason}</small>}
                    </span>
                    <b className={row.status === '新增' ? 'lime' : row.reason ? 'gold' : 'fine'}>{row.status}</b>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="actions wrap">
          {running ? (
            <button
              className="secondary"
              disabled={stopping || !active.length}
              onClick={() => {
                setStopping(true)
                controller.current?.abort()
              }}
            >
              {stopping ? '正在取消…' : '取消'}
            </button>
          ) : finished ? (
            <>
              <button
                className="secondary"
                onClick={() => {
                  reset()
                  setPicked(undefined)
                  setDirectory('')
                }}
              >
                继续导入
              </button>
              <button className="primary" onClick={openLibrary}>
                查看 Demo 库 <ArrowRight />
              </button>
            </>
          ) : (
            <>
              <button className="secondary" disabled={scanning} onClick={back}>
                返回
              </button>
              <button className="primary" disabled={!total || scanning} onClick={run}>
                开始导入 <ArrowRight />
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
