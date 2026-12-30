import { useRef, useState } from 'react'
import { ArrowRight, Check, CheckCircle2, FolderOpen, HardDriveDownload, UploadCloud } from 'lucide-react'
import type { Job, Library, Match } from './types'
import { cancelJob, postDemo, send, waitJob } from './api'
import { FolderImport } from './FolderImport'
import { sourceNames } from './format'
import { Field, Modal, Progress, Warn } from './ui'

type Props = {
  library: Library
  edit?: Match
  initialFolder?: boolean
  choose: (id: string) => void
  close: () => void
  refresh: () => Promise<Library>
  openLibrary: () => void
}

export function ImportDialog(props: Props) {
  const { library, choose, close, refresh, openLibrary } = props
  const [batch, setBatch] = useState(!!props.initialFolder)
  const [file, setFile] = useState<File>()
  const [source, setSource] = useState('auto')
  const [force, setForce] = useState(false)
  const [busy, setBusy] = useState(false)
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState('')
  const [hover, setHover] = useState(false)
  const [edit, setEdit] = useState(props.edit)
  const input = useRef<HTMLInputElement>(null)
  const controller = useRef<AbortController | null>(null)
  const accept = (f: File) => {
    setFile(undefined)
    setError('')
    if (!/\.dem$/i.test(f.name)) {
      setError('请选择解压后的 .dem 文件。RAR 或 ZIP 需要先解压。')
      return
    }
    if (f.size > 2 * 1024 ** 3 || f.size < 1024) {
      setError('文件过小或超过 2 GiB 上限')
      return
    }
    setFile(f)
  }
  async function run() {
    if (busy || !file) return
    setBusy(true)
    setError('')
    controller.current = new AbortController()
    try {
      const job = await postDemo(
        file,
        source,
        force,
        (fraction) => setJob({ fraction, kind: 'upload', message: '传入本地分析服务', id: '', state: 'working' }),
        controller.current.signal,
      )
      const done = await waitJob(job, setJob)
      const updated = await refresh()
      const loaded = updated.matches.find((m) => m.id === done.mid)
      if (!done.duplicate && loaded && source !== 'auto' && source !== loaded.source) {
        await send('/api/matches/' + loaded.id, { source, label: loaded.label, notes: loaded.notes })
        await refresh()
      }
      choose(done.mid!)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      setJob(null)
    }
  }
  const storeInfo = async () => {
    if (busy || !edit?.label.trim()) return
    setBusy(true)
    setError('')
    try {
      await send('/api/matches/' + edit.id, { label: edit.label, source: edit.source, notes: edit.notes })
      await refresh()
      close()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (batch)
    return <FolderImport back={() => setBatch(false)} close={close} refresh={refresh} openLibrary={openLibrary} />
  return (
    <Modal wide title={edit ? '比赛信息' : '导入 Demo'} close={close} locked={busy}>
      {error && <Warn>{error}</Warn>}
      {edit ? (
        <div className="form-stack">
          <label className="field">
            比赛名称
            <input
              value={edit.label}
              maxLength={120}
              onChange={(e) => setEdit({ ...edit, label: e.target.value })}
            />
          </label>
          <Field
            label="来源"
            value={edit.source}
            options={Object.entries(sourceNames)}
            onChange={(source) => setEdit({ ...edit, source })}
          />
          <label className="field">
            复盘笔记
            <textarea
              maxLength={2000}
              rows={4}
              value={edit.notes}
              onChange={(e) => setEdit({ ...edit, notes: e.target.value })}
            />
          </label>
          <div className="facts">
            <p>{edit.filename}</p>
            <p>
              {edit.server} · 补丁 {edit.patch} · 几何版本 {edit.geometry}
            </p>
            <p>
              每次采样约 {(edit.interval * edit.step * 1000).toFixed(2)} ms　解析 {edit.parseSeconds.toFixed(1)}{' '}
              秒
            </p>
            <p>
              逐发 {edit.rawCounts.fire_bullets}　伤害 {edit.rawCounts.player_hurt}　弹着{' '}
              {edit.rawCounts.bullet_impact}
            </p>
            <p>{edit.missing.length ? '缺少字段 ' + edit.missing.join(' / ') : '基础视角和比赛状态字段齐全'}</p>
          </div>
          <div className="actions">
            <button className="secondary" onClick={close} disabled={busy}>
              返回
            </button>
            <button className="primary" onClick={storeInfo} disabled={busy || !edit.label.trim()}>
              <Check /> 保存
            </button>
          </div>
        </div>
      ) : busy ? (
        <Progress
          job={job}
          onCancel={() => {
            if (job?.id) void cancelJob(job)
            else controller.current?.abort()
          }}
        />
      ) : (
        <div className="form-stack">
          <input
            type="file"
            ref={input}
            hidden
            accept=".dem"
            onChange={(e) => {
              if (e.target.files?.[0]) accept(e.target.files[0])
              e.target.value = ''
            }}
          />
          <button
            className={'drop' + (hover ? ' hover' : '')}
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault()
              setHover(true)
            }}
            onDragLeave={() => setHover(false)}
            onDrop={(e) => {
              e.preventDefault()
              setHover(false)
              if (e.dataTransfer.files[0]) accept(e.dataTransfer.files[0])
            }}
          >
            {file ? (
              <>
                <CheckCircle2 />
                <b>{file.name}</b>
                <small>{(file.size / 1024 / 1024).toFixed(1)} MiB · 点击重新选择</small>
              </>
            ) : (
              <>
                <UploadCloud />
                <b>拖入录像，或点击选择</b>
                <small>CS2 · 竞技模式 · .dem · 最大 2 GiB</small>
              </>
            )}
          </button>
          <button className="secondary" onClick={() => setBatch(true)}>
            <FolderOpen />
            目录批量导入
          </button>
          <Field label="录像来源" value={source} options={Object.entries(sourceNames)} onChange={setSource} />
          <label className="checkbox">
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
            重新解析并另存一份，不覆盖旧标注
          </label>
          <p className="fine">
            支持 Mirage、Inferno、Anubis、Cache、Dust II 和 Nuke。Mirage 可回放，其余地图可做数据分析和选手对比。
            仅在本机处理。默认按录像内容识别重复文件。同一场重复导入只统计一次。完美与 5E 兼容性待实录验证。
          </p>
          <div className="actions">
            <button className="secondary" onClick={openLibrary}>
              <HardDriveDownload size={16} />
              {library.samples.length ? '比赛库与本地样本' : '比赛库'}
            </button>
            <button className="primary" disabled={!file} onClick={run}>
              导入并分析 <ArrowRight />
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}

export function Guide({ close }: { close: () => void }) {
  return (
    <Modal title="复盘说明" close={close}>
      <div className="guide">
        <h3>回放操作</h3>
        {[
          ['空格', '播放或暂停'],
          ['←  →', '前后移动一个采样点'],
          ['Shift + ← / →', '上一发或下一发'],
          ['V', '切换第一与第三人称'],
          ['R', '同一帧交换双方，载入对手的报告'],
          ['M', '切换俯视图'],
          ['H', '显示或隐藏三维辅助标记'],
          ['[　]', '连续复盘的上一段与下一段'],
          ['F', '展开或还原回放'],
          ['左键拖动 / 滚轮', '环绕观察 / 缩放'],
          ['右键或 Shift 拖动', '平移第三人称相机'],
        ].map(([k, t]) => (
          <div className="row spread" key={k}>
            <span>{t}</span>
            <kbd>{k}</kbd>
          </div>
        ))}
        <h3>独立复核</h3>
        <p>先隐藏预测，自行判定接触、对手和动作，再对照自动结果。独立标注不会修改复盘报告。</p>
        <a className="text-btn lime" href="/?audit=1">
          进入独立复核 →
        </a>
        <h3>补充片段</h3>
        <p>
          在片段列表底部进入回合浏览，选择对手并点击整回合时间轴。添加交火后可以修订时间和分类。相同目标在同一时段只保留一份有效记录。
        </p>
        <h3>两种画幅</h3>
        <p>
          顶部的统计画幅决定目标入画与首见时机。回放内可临时切换画幅，只改变查看方式。4:3
          先按较窄的水平视野投影，再横向拉伸。录像通常不包含选手真实的显示设置。
        </p>
        <h3>定位某一枪</h3>
        <p>
          点击时间轴右下角的 tick
          复制本机链接。链接保留比赛、选手、统计画幅和这一帧，仅在当前本机比赛库有效。图层中的人体采样点与判定共用坐标，第三人称的红点表示被静态物体遮挡或在画外。
        </p>
        <h3>数据边界</h3>
        <p>
          本地离线复盘使用静态地图和近似人体。视角中心、开火事件、弹着点分别记录。击杀、命中部位来自事件，首见、头线和准星覆盖由几何估计。第三人称会剖切射手背后的前景墙面，不改变第一人称遮挡。俯视锥显示眼高水平截面，楼层合并。视角波动不等于生理手抖。
        </p>
        <h3>样本筛选</h3>
        <p>
          对枪时间只在有稳定视线、持枪且无重大干扰的片段统计。提前枪、烟闪、穿射、多人、采样缺口和推断不清的目标可单独复核。标注仅作用于当前比赛、选手和统计画幅。
        </p>
        <p className="fine">
          地图遮挡数据来自 Awpy Data，几何版本见各场比赛信息。导入器使用 demoparser2。更详细的计算方式见项目
          METRICS.md。
        </p>
      </div>
    </Modal>
  )
}
