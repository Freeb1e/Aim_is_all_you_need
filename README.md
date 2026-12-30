# AIM · Aim is all you need

**CS2 瞄准复盘工作台**。导入竞技比赛录像，按选手分析预瞄、首发和连射表现。在 Mirage 上，还能从整场报告跳到具体交火，逐帧对照准星、身法和伤害事件。全程在本机运行，无需启动游戏。

[快速开始](#快速开始) · [复盘示例](#复盘示例) · [指标字典](./METRICS.md) · [验收记录](./VALIDATION.md) · [开发指南](#开发指南)

![Mirage 第 7 回合，donk 与 xertioN 的交火片段、第三人称视角、瞄准轨迹和逐发时间轴](./docs/replay.png)

## 快速开始

在 **Windows x64** 上安装 **Python 3.13 x64**（带 `py` 启动器）和 **Node.js 22**。3D 回放需要支持 WebGL 2 的浏览器。

1. **启动**。下载并解压仓库，双击根目录的 [Start.cmd](./Start.cmd)。首次启动会创建虚拟环境、安装依赖、下载地图数据并构建页面，需要联网。浏览器会自动打开，默认地址为 [127.0.0.1:8765](http://127.0.0.1:8765/)。端口被占用时以启动窗口显示的地址为准。
2. **导入**。点击右上角的 **导入 Demo**，拖入已解压的 CS2 竞技录像（`.dem`，单个文件最大 2 GiB），点击 **导入并分析**。首次使用请自备录像。完美世界与 5E 的兼容性仍待实录验证。
3. **选择选手**。在顶部选择比赛、选手和统计画幅（16:9 或 4:3）。打开 **整场报告**，点击一项指标查看样本。想逐帧看交火，推荐从 Mirage 开始。

关闭网页后，服务仍在本机运行。双击 [Stop.cmd](./Stop.cmd) 可停止服务，并取消尚未完成的分析任务。

| 地图 | 整场报告、枪械分析、趋势与对比 | 交火回放 |
| --- | :---: | :---: |
| Mirage | 支持 | 第一人称、第三人称、俯视 |
| Inferno、Anubis、Cache、Dust II、Nuke | 支持 | 暂未开放 |

## 复盘示例

截图中，donk 用 M4A1-S 击杀了 xertioN。第一发开火时，准星到位了吗？对照时间轴可以看到，首发比准星进入目标区早了 **156 ms**，直到第 **3** 发才造成伤害。

用自己的 Mirage 录像复盘时，可以按这个顺序看。

1. 在 **交火复盘** 里选一段交火。按 `V` 切到第一人称，按 `H` 隐藏辅助标记，先看一遍准星走向。
2. 再按 `H` 打开辅助标记，在时间轴上依次查看 **首见、启动、进区、首伤** 标记。打开 **逐发记录**，对照每一发的开火方向和目标位置。
3. 按 `R` 切到对手的同一时刻，检查双方的视野差异。点击时间轴右下角的 Tick 复制本机定位链接，或在右侧面板中添加笔记。

<details>
<summary>查看回放快捷键与相机操作</summary>

| 操作 | 功能 |
|---|---|
| 空格、← / → | 播放暂停、逐采样点前后移动 |
| Shift + ← / → | 跳到上一次或下一次开火 |
| V、M、H | 第一与第三人称切换、俯视回放、隐藏或显示 3D 辅助标记 |
| R | 以当前对手为复盘对象，保持 tick 与统计画幅 |
| F、Esc | 展开或退出回放 |
| [ 和 ] | 连续复盘的前一段、后一段 |
| 左键拖动、滚轮、右键或 Shift 拖动 | 环绕、缩放、平移第三人称相机。图层菜单可选跟随射手、全景、目标。 |
| 回合浏览 | 选择回合与对手，点整回合时间线跳转。按窗口载入，左右按钮移动约九秒。 |

</details>

## 从整场数据找到值得回看的片段

| 想解决的问题 | 从哪里看 |
| --- | --- |
| 哪类对枪最容易丢首发？ | **整场报告** · 按阵营、武器和距离筛选，点开预瞄偏差、定位耗时或首发命中的样本明细。 |
| 连射到第几发开始散？ | **枪械分析** · 选中同一选手的多场比赛，按姿态、距离和连射长度比较轨迹与分段命中率。 |
| 最近几场是否有改善？ | **选手趋势** · 选择同一 Steam ID 的比赛，查看各场样本量和指标变化。列表中的日期取自录像文件修改时间。 |
| 同场比赛里，队友的瞄准方式有何不同？ | **选手对比** · 选择 2–5 名选手，切换共同对局或各自对局。点击指标名核对样本和逐场数据。 |
| 怎样整理重复导入的录像？ | **比赛库** · 按地图、昵称、来源或笔记检索，指定参与统计的副本，也可以归档和恢复比赛。 |

### 读懂指标

- **区分记录与估计。** 开火、伤害和击杀来自 Demo 事件。首见、头部位置和准星覆盖由静态地图与人体采样点估算。烟雾、动态遮挡和动画可能使结果偏离玩家当时的画面。
- **比较前先统一统计画幅。** 统计画幅影响视野判定、报告和标注。回放窗口的临时画幅仅改变显示。地图版本有差异时，严格计时默认排除相关样本。开启「忽略地图版本」后，估算值会进入各场统计、对比和导出。
- **留意缺失值和样本量。** `—` 表示数据缺失。录像缺少弹着事件时，只能对照开火方向，无法还原真实弹孔。视角波动也会受到跟枪、主动修正和采样率影响。

[指标字典](./METRICS.md) 记录计算方法和统计分母。[验收记录](./VALIDATION.md) 记录早期 Mirage 样本的实测结果和已知偏差。

## 本地数据与导出

服务仅监听本机回环地址。比赛库、分析报告、地图和标注默认保存在 `.aim/`。迁移时先停止服务，备份整个目录，并单独保留原始 `.dem`。启动前可用 `AIM_DATA_DIR` 指定其他数据目录。

在 **选手趋势** 中可以下载当前报告的 JSON，或按交火、逐发、稳定性导出 CSV。分享前请检查选手 ID、昵称、笔记和本机链接。复盘链接需要接收方在本机拥有对应的比赛数据。

## 开发指南

在项目根目录打开 PowerShell。手动安装或更新依赖时运行 `.\setup.cmd`，随后用 `.\Start.cmd` 启动。

### 批量分析

把解压后的录像放在项目根目录下的 `miragedemo/`，或直接指定单个文件。用 `--player` 预生成指定选手的报告。

```powershell
# 批量导入并生成所有选手的两种画幅报告
.\.venv\Scripts\python.exe -m aim.cli --samples --player "*" --aspect both

# 也可以导入单个文件，按名字或 Steam ID 指定玩家
.\.venv\Scripts\python.exe -m aim.cli "D:\matches\mirage.dem" --source perfect --player "昵称" --aspect "4:3"

# 启动但不自动打开浏览器
.\Start.cmd --no-browser --port 8765
```

### 本地开发与测试

```powershell
# 安装测试依赖，运行无需比赛录像的测试
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest -q -m "not samples"

# 构建前端，或在后端运行时启动开发服务器
npm --prefix web run build
npm --prefix web run dev
```

Vite 默认使用 [127.0.0.1:5192](http://127.0.0.1:5192/)，将 `/api` 代理至本机 8765 端口。带 `samples` 标记的测试及 [浏览器测试](./tests/browser_suite.py) 依赖指定的本地比赛样本。

<details>
<summary>手动指定地图数据包</summary>

安装脚本使用 Awpy 的两份地图数据，分别用于 Mirage 回放和六张地图的可见性分析。可提前准备 [2000883](https://github.com/pnxenopoulos/awpy-data/releases/tag/2000883) 与 [2000950](https://github.com/pnxenopoulos/awpy-data/releases/tag/2000950) 的 `geometry.zip`，在安装时指定文件路径。Python 和 npm 依赖仍需网络或本地缓存。

```powershell
.\setup.cmd --archive "D:\maps\2000883\geometry.zip" --analysis-archive "D:\maps\2000950\geometry.zip"
```

</details>

<details>
<summary>代码结构与分析版本</summary>

| 模块 | 职责 |
| --- | --- |
| `aim/ingest.py`、`timeline.py`、`weapons.py` | [demoparser2](https://github.com/LaihoE/demoparser) 解析、正式回合、事件归属、时间轴及武器名称 |
| `aim/geometry.py`、`sight.py`、`plan_view.py`、`ambient.py` | 空间投影、静态射线、可见性、多层平面图和只用于渲染的环境光 |
| `aim/events.py`、`metrics.py`、`kinematics.py`、`global_metrics.py` | 交火分段、定位与身法、过冲、抖动、连射及角分布 |
| `aim/report.py`、`replay.py`、`storage.py` | 缓存、报告、逐帧片段和标注事务 |
| `aim/server.py`、`jobs.py`、`worker.py`、`launch.py` | FastAPI、本机队列、可取消的独立进程及启动器 |
| `aim/validate.py`、`audit.py`、`tests/` | 隐去伤害后的对照、独立标注和回归测试 |
| `web/src/`、`web/src/scene/` | React + TypeScript 页面，Three.js 原创人体代理、相机及叠加显示 |

改变算法时更新 `aim/config.py` 的 ANALYSIS 并重新生成报告。改变原始回合数据结构时单独评估 SCHEMA 和迁移。测试与已知偏差见 [验收记录](./VALIDATION.md)。

</details>

[原始设计与验收目标](./PROJECT_PLAN.md) · [指标字典](./METRICS.md) · [历史验收记录](./VALIDATION.md)
