# 知芽 MindSprout · 交付使用说明

本仓库保存完整应用源码、产品 Skills、测试、依赖锁文件和静态素材。原始教材、`data/` 课程数据、账号数据库及密钥不纳入 Git；本地原件单独保留。克隆仓库后，需自行准备对应教材并按照下文配置和初始化，才能运行完整实例。现有 Docker / Railway 文件保留自交付包，仍依赖未随仓库分发的数据与种子数据库，不能直接视为已验证的云部署方案。

说明如何访问、体验、安装、运行和验证本项目。

知芽是一套面向《临床营养学》的 Web 学习应用，使用WorkBuddy助力开发，采用 React 前端、Express 后端与 pi SDK 智能体运行时。支持教材阅读、带原页出处的课程答疑、分步讲解、启思对话、重点梳理、自测与错因诊断，并提供学习计划、复习、笔记、知识图谱和可选语音朗读。当前演示版本以《临床营养学》课本为主，后续将支持自定义教材导入。

**评委体验：直接访问 [知芽网站](http://jszj.tungstencloud.cn:11311/)，无需安装。
备用：http://52.141.41.87/
另有专有域名：https://www.mindsprout.cyou/  访问较慢，故作为备选访问链接。服务器端服务已配置Key等凭证，访问即可体验。

## 1. 快速体验：约 10 分钟

### 访问与登录

使用电脑或手机上的现代浏览器打开 **http://jszj.tungstencloud.cn:11311/**。推荐使用较新的 Chrome、Edge 或 Safari，允许本站 Cookie；语音体验需设备具备音频播放能力，无需麦克风或专用硬件。

- **正式体验**：点击「注册」，自行设置用户名、昵称与密码，再登录。用户名为 3–32 位字母、数字或下划线；密码为 8–128 位。
- **临时体验**：点击「访客登录」，使用提供的访客暗号：【神奇四侠】。访客账号及学习记录从创建起保留 7 天，退出后再次用暗号进入会新建账号；需要长期保留记录时使用正式账号。

### 建议验收顺序

| 时间 | 操作 | 可观察结果 |
| --- | --- | --- |
| 0–1 分钟 | 登录，点击右下角「小芽」ai助手，询问：“这个系统能做什么” | 收到小芽回复，可即时理解系统能力 |
| 1–2 分钟 | 从「全书总览」页面，下滑到选择一个章节；点击“学习本章” | 进入对应章节，能打开教材阅读并查看原页 |
| 2–4 分钟 | 在「开始学习」选择课程答疑，输入下方示例问题 | 展示生成与核验过程；成功回复附有可展开的教材出处 |
| 4–5 分钟 | 点击一条出处，查看摘录、书内页码、PDF 页序和原页 | 能核对回答的教材来源，并在本章内翻页 |
| 5–7 分钟 | 使用「重点梳理」或「自测练习」，完成一道自测题 | 能看到重点或题目；提交后才显示答案与反馈 |
| 7–8 分钟 | 使用 「知识图谱」| 查看各知识点关系 |
| 8–9 分钟 | 打开「启思对话」，输入一个本章疑问并回答一次追问 | 逐轮追问，个人探索图记录本次真实对话 |
| 9–10 分钟 | 打开「学习记录」恢复刚才的会话；可选点击已核验回复的「朗读」 | 对话保留所属章节；已配置语音时可播放和暂停 |

其余可自由探索系统其他功能，如学习计划，复习中心，成就与收藏等。

可直接复制的体验输入：

```text
课程答疑：请概括当前章节的三个核心概念，并给出教材出处。
重点梳理：请梳理本章的重点，并说明哪些内容需要结合原页理解。
自测练习：请根据本章内容给我一组自测题。
启思对话：我想理解本章的一个核心概念，请先问我一个问题。
```

课程教学会话绑定当前章节；跨章内容先切换章节。重点、题目与回答由模型生成，不要求每次措辞完全一致。依据不足或尚未复核的内容可能被拒绝作为结论，应结合提示及原页判断。

## 2. 交付内容与文件结构

```text
PiForLearn/
├─ README.md                   项目总体说明与技术文档入口
├─ package.json / package-lock.json   Node 依赖与运行命令
├─ requirements.txt            Python 依赖清单
├─ .env.example                服务端配置模板
├─ .pi/
│  ├─ skills/                  9 个产品 Skill
│  └─ references/              共同教材规则
├─ src/                        React 前端
├─ server/                     API、账号、智能体和数据存储
├─ shared/                     前后端共享类型与校验规则
├─ scripts/                    教材处理、检查与运维脚本
├─ tests/                      离线自动化测试
├─ public/                     插图等静态素材
├─ 原始教材/                   指定版本 PDF，需自行合法准备
├─ data/
│  ├─ course/                  教材目录、索引、原页、图谱及复核版本
│  ├─ learning.sqlite          账号与个人学习数据，运行时生成
│  └─ tts/                     可选语音缓存
└─ dist/                       npm run build 生成的前端资源
```

完整源码交接应包含运行源码、锁文件、`.pi/`、`public/`、脚本和配置模板。`node_modules/` 可按锁文件重新安装，`dist/` 可重新构建；后端通过 `tsx` 启动，运行环境仍需 Node 依赖。

`data/course/` 中的原文、原页和归档也包含教材内容。运行完整实例需匹配的 PDF。模型密钥、`.env`、`Key/`、部署凭据和真实个人数据库通过受控方式分别交接。



## 2. 本地安装与运行

### 依赖条件

| 条件 | 要求 |
| --- | --- |
| Node.js | `>=22.19.0`，建议使用已核对的 `22.19.0` 复现；需要内置 `node:sqlite` |
| npm | 随 Node 安装，使用 `npm ci` 按 `package-lock.json` 安装 |
| Python | 推荐 `3.12`，`python` 命令应指向该环境 |
| Python 库 | `requirements.txt` 固定 `PyMuPDF==1.27.2.3` |
| 浏览器 | 较新版本 Chrome、Edge 或 Safari；自动化界面检查另需 Chrome/Chromium |
| 教材 | 当前版本的《临床营养学》PDF，与索引记录的 SHA-256 一致 |
| 外部网络 | 安装时需访问依赖源；AI 功能需访问所配置模型 API；朗读另需 TTS API |
| 主机 | 可运行 Node/Python 的电脑或服务器；不要求专用硬件，2 GB 服务器建议后台并发均设为 1 |

### 第一步：准备源码与教材

解压完整应用源码，在**项目根目录**打开 PowerShell。先检查环境：

```powershell
node --version
npm --version
python --version
```

将有权使用的教材放入 `原始教材/`，当前工作区使用的文件名为 `55.+临床营养学.pdf`。该目录应仅保留本项目指定版本的一份 PDF，勿混入其他版本或扫描件。

### 第二步：安装依赖和配置

```powershell
npm ci
python -m pip install -r requirements.txt

# 仅在首次配置且 .env 不存在时复制，保留已有配置
if (-not (Test-Path -LiteralPath .env)) {
    Copy-Item -LiteralPath .env.example -Destination .env
}
```

编辑 `.env`，使用接收方自己的服务端模型配置。以下为教学模型配置示例，需将占位密钥替换为有效值：

```dotenv
HOST=127.0.0.1
PORT=3000
MODEL_BASE_URL=https://api.deepseek.com
MODEL_ID=deepseek-flash
MODEL_COMPAT=deepseek
MODEL_API_KEY=replace_with_your_model_api_key
MODEL_TIMEOUT_MS=180000
MODEL_THINKING=off
```

模型需支持当前调用使用的工具和结构化输出；原页图表复核还需要图片输入能力。更换供应商时同时检查地址、模型名与兼容模式，不应仅替换密钥。

### 第三步：初始化教材、构建并启动

```powershell
npm run prepare:course
npm run build
npm start
```

保持终端运行，用浏览器打开 **http://127.0.0.1:3000**。首次在本机直连页面创建管理员；初始化只接受本机直连，不接受代理转发。随后可注册普通账号体验学习。终端按 `Ctrl+C` 停止服务。

`prepare:course` **默认初始化第二章及全书目录，并保留已有索引**，不会从空白环境一次生成全部章节、图谱和复核结果。首次验收请先用第二章；需要其他章节时，由管理员进入「教材导入」选择章节并执行导入，此过程需要有效模型配置。也可接收经过授权的完整课程数据快照及其匹配 PDF。

PDF 必须与现有索引匹配；仅拿到索引而没有对应教材不能完整运行。当前演示版本处理流程面向指定教材版本。

`npm run build` 执行插图检查、TypeScript 类型检查与 Vite 构建，输出 `dist/`；`npm start` 启动同时提供页面与 API 的 Express 服务。后续源码、依赖和教材均未变化时，可直接 `npm start`；源码更新后需重新构建。

### 开发模式

在两个终端中分别执行：

```powershell
# 终端一：后端，默认 127.0.0.1:3000
npm run dev
```

```powershell
# 终端二：前端，默认 127.0.0.1:5173
npm run dev:web
```

开发时访问 **http://127.0.0.1:5173**，Vite 将 `/api` 请求转发到后端；首次管理员初始化仍使用后端直连地址 `http://127.0.0.1:3000`。

## 4. 配置与网站连接

配置模板见 [`.env.example`](../.env.example)，修改后重启服务生效。

| 配置 | 用途与默认值 |
| --- | --- |
| `MODEL_API_KEY` | AI 教学、小芽、章节导入、图谱和复核的服务端模型密钥；有优先级，见下文 |
| `MODEL_BASE_URL` / `MODEL_ID` | 默认 `https://api.deepseek.com` / `deepseek-flash` |
| `MODEL_COMPAT` | 模板为 `deepseek`；其他兼容接口按需改为 `openai` |
| `MODEL_TIMEOUT_MS` | 默认 `180000` 毫秒 |
| `MODEL_THINKING` | 模板为 `off`；教学请求还受页面的思考开关控制 |
| `TTS_API_KEY` | 可选，仅朗读需要；也支持 `MIMO_API_KEY` |
| `TTS_BASE_URL` / `TTS_MODEL` / `TTS_VOICE` | 默认 `https://api.xiaomimimo.com/v1` / `mimo-v2.5-tts` / `茉莉` |
| `HOST` / `PORT` | 默认 `127.0.0.1` / `3000`；本机访问无需修改 |
| `ALLOWED_ORIGINS` | 对外访问时配置允许的完整来源，如 `https://your-domain.example`；多个以逗号分隔 |
| `LEARNING_DATA_DIR` | 业务数据目录，默认项目根目录 `data/`；教材库仍按项目根目录 `data/course/` 读取，迁移时需同步安排目录或链接 |
| `GRAPH_CONCURRENCY` / `REVIEW_CONCURRENCY` | 默认 `8` / `6`；2 GB 服务器推荐均为 `1` |

教学模型密钥读取顺序：`MODEL_API_KEY` → `DEEPSEEK_API_KEY` → `MODEL_API_KEY_FILE` 指定的文件（默认 `Key/测试用Key2.txt`）。TTS 为 `TTS_API_KEY` → `MIMO_API_KEY` → `TTS_API_KEY_FILE`（默认 `Key/TTS_Key.txt`）。两类密钥相互独立，只在服务端配置，浏览器不需输入。

阅读已有教材、查看已有图谱与学习记录不需要新发起模型生成；AI 教学和后台生成需要有效模型账户及余额，朗读另需 TTS 配置和余额。

### 对外访问与接收方部署

- **使用已有站点**：访问前述 HTTPS 入口，按站点账号登录即可；无需连接数据库或开发电脑。
- **同一局域网访问**：管理员初始化完成后，将 `HOST` 改为 `0.0.0.0`，配置实际页面来源，例如 `ALLOWED_ORIGINS=http://192.168.1.20:3000`；重启服务并允许主机防火墙入站 TCP 3000。其他设备访问主机的实际局域网 IP，不能使用自己的 `127.0.0.1`。
- **部署公网新实例**：先完成本地安装、管理员初始化及验收，再配置域名、HTTPS 反向代理、允许来源、持久数据与服务守护。远程无桌面服务器可通过 SSH 本地端口转发访问后端进行首次初始化；后端使用默认 3000 端口时，可用 `ssh -L 3000:127.0.0.1:3000 your_user@your_host`，再在本机浏览器打开 `http://127.0.0.1:3000`，本地该端口须空闲。

现有公网实例的专用服务器配置、备份和发布步骤见[服务器部署与运维](deployment.md)。当前站点不依赖开发电脑保持开机。仓库中旧 Docker/云启动脚本仍有旧共享口令与预置数据依赖，交接优先使用本文已核对的源码启动流程；正式账号不通过 `APP_ACCESS_PASSWORD` 配置。

## 5. Skill、智能体与工作流如何使用

### 加载方式

产品 Skill 位于 **[`.pi/skills/`](../.pi/skills/)**，共 9 个，各以 `SKILL.md` 定义；共同教材规则位于 [`.pi/references/course-rules.md`](../.pi/references/course-rules.md)。应用运行时自动加载，用户通过网页操作，无需逐个安装 Skill。

服务端通过 pi SDK 的 `loadSkillsFromDir` 读取指定目录，由受控资源加载器注入 Skill 和规则，再使用原生 `/skill:<name>` 调用。教学 Skill 共用 `CourseAgent` 执行器；章节导入、知识图谱和原页复核使用独立执行器。悬浮小芽是单独的助手智能体，用于向导和聊天。

### 调用入口

| Skill 名称 | 网页调用方式 | 执行条件 |
| --- | --- | --- |
| [`course-qa`](../.pi/skills/course-qa/SKILL.md) | 「开始学习」→课程答疑，输入本章问题 | 已登录、已导入章节、教学模型可用 |
| [`step-by-step`](../.pi/skills/step-by-step/SKILL.md) | 选择分步讲解，按每轮提示回应 | 同上 |
| [`socratic`](../.pi/skills/socratic/SKILL.md) | 左侧「启思对话」，选择知识点或输入疑问 | 同上；每轮追问并记录探索图 |
| [`key-points`](../.pi/skills/key-points/SKILL.md) | 选择重点梳理 | 同上 |
| [`self-test`](../.pi/skills/self-test/SKILL.md) | 选择自测练习，逐题提交答案 | 同上；默认每轮 5 题 |
| [`error-diagnosis`](../.pi/skills/error-diagnosis/SKILL.md) | 选择错因诊断，描述自己的错误或疑问 | 同上 |
| [`chapter-import`](../.pi/skills/chapter-import/SKILL.md) | 「教材导入」→选择章节→「导入所选章节」 | 管理员、指定教材、教学模型可用 |
| [`knowledge-graph`](../.pi/skills/knowledge-graph/SKILL.md) | 「知识图谱」→生成；也可在对话输入「生成本章知识图谱」或 `/skill:knowledge-graph` | 管理员、已导入章节、教学模型可用；普通用户可读已有图谱 |
| [`textbook-review`](../.pi/skills/textbook-review/SKILL.md) | 「图表与公式复核」→「继续未完成复核」 | 管理员、教材原页、模型支持图片输入 |

表中的 Skill 名称是运行时标识。教学模式可由用户明确选择，自动模式再按问题意图选择；通常直接使用网页入口即可。

需要将产品 Skills 复用到其他 AgentHarness 环境（如Workbuddy）时，除了复制 Skill 与共同规则，还须实现相应课程工具、教材数据接口、输出校验和持久化。主教学工具为 `search_textbook`、`read_evidence`、`validate_citations`、`get_learning_progress`；章节导入和图谱分别需要 `read_import_chapter`、`read_graph_batch`。单独复制提示文件不能得到完整网站能力。

### 执行流程与后台任务

教学主流程为：**选章节与模式 → 加载 Skill → 检索/读取本章教材 → 模型生成 → 程序校验结构、摘录与出处 → 必要时修复一次 → 保存学习记录并展示**。引用核验完成前的流式文字是待核验草稿；失败时可能撤回，不应将草稿当成最终答案。

章节导入和图谱任务在服务端执行，离开页面后继续，进度可重新打开查看；失败按页面提示重试。原页复核按页保存结果，暂停后停止后续排队；已在处理的页面会先完成。程序重启后，未完成任务需按状态提示继续或重试。

管理员批量维护的可选命令：

```powershell
# 服务运行时：为已导入章节补齐图谱，使用服务端模型配置
$env:CHECK_USERNAME = Read-Host '管理员用户名'
$env:CHECK_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host '管理员密码' -AsSecureString)).Password
npm run generate:graphs
Remove-Item Env:CHECK_USERNAME, Env:CHECK_PASSWORD
```

该脚本默认访问本机配置的服务端口；需要访问其他实例时设置 `GRAPH_SERVER_URL`。必须使用有图谱管理权限的账号，网页中已登录不会自动为终端脚本提供身份。

```powershell
# 先停止网页服务，再执行原页复核；完成后重新 npm start
npm run review:course
```

这些操作会调用外部模型并可能产生费用。原页复核不要与网页复核或其他复核进程同时写入同一教材目录。

## 6. 测试命令与验收示例

### 离线自动检查

完成依赖安装与教材准备后，在项目根目录执行：

```powershell
npm test
npm run build
```

预期：测试输出没有失败项且命令退出码为 `0`；构建通过插图检查、类型检查和前端打包，生成 `dist/`。离线表示不调用真实模型，仍需要测试所依赖的本地教材与素材。

账号功能可补充检查：

```powershell
npm run check:accounts
npm run check:accounts-ui
```

### 服务连通检查

保持服务运行，在另一个 PowerShell 终端执行：

```powershell
Invoke-RestMethod -Uri http://127.0.0.1:3000/healthz
```

预期 HTTP `200`、响应 JSON 为 `{"ok":true}`。公网可将地址换为 `https://www.mindsprout.cyou/healthz`。未登录访问 `/api/health` 返回 `401` 是鉴权行为；使用公开的 `/healthz` 检查存活即可。

### 人工验收样例

| 编号 | 前提与操作 | 通过标准 |
| --- | --- | --- |
| T01 访问 | 打开网站，注册并登录普通账号 | 可进入学习空间，显示当前登录身份 |
| T02 教材 | 选已导入章节，打开「教材阅读」并翻页 | 能显示原页；页码随操作变化且不越过本章边界 |
| T03 教学与出处 | 输入「请概括当前章节的三个核心概念，并给出教材出处」 | 最终回复通过核验；出处可打开，摘录、页码与原页可检查 |
| T04 自测 | 生成自测并提交一题答案 | 提交前不展示答案；提交后有反馈与依据，原始作答保存 |
| T05 启思 | 新建探索，输入疑问并回应一次 | 围绕当前问题逐轮追问，探索图能看到本次真实回答 |
| T06 保存 | 刷新页面，从学习记录恢复刚才的会话 | 可恢复所属章节、消息与已有作答 |
| T07 可选朗读 | 配置 TTS，点击已核验回复的「朗读」 | 可播放、暂停、继续或停止；未配置时提示配置问题 |
| T08 可选管理 | 管理员选择一个未导入章节并导入 | 任务状态可查看；成功发布后章节可进入学习，失败能看到原因并重试 |

T03–T05、T08 需要教学模型，T07 需要语音服务；调用需具备有效网络、账户与余额。语义内容仍需结合原页检查，自动出处匹配不代表所有解释均已人工审核。

真实 API 联调可按需选择以下命令，**会产生外部服务调用，可能收费**：

```powershell
npm run check:live
npm run check:socratic-live
npm run check:tts-live
```

## 6. WorkBuddy在本项目开发中的作用
1.辅助需求分析
在前期调研分析阶段，团队向 WorkBuddy 提出医学生学习应用痛点与市场需求调研任务，以及其workbuddy交付包含产品机会分析、图表、来源和局限说明的 HTML 报告。

2.数据分析
在skill开发关键阶段，团队运用 WorkBuddy 对知芽平台的接口探测记录和业务对象 ID 进行统计与数据可视化，并在产出的报告中核对请求结果、证据覆盖率及其与说明书的统计口径差异。

3.技术测试与验证
后期版本迭代阶段，展示 WorkBuddy 读取知芽平台的接口探测记录并核对调用形态，区分 404 的不同成因，同时结合 05_classify.py 中的接口路径分类，为只读 Skill 的可用性判断提供依据，为知芽平台的迭代提供依据。



# 第三方许可声明：Pi SDK

知芽 MindSprout 使用 Pi SDK 提供智能体运行、会话管理及 Skill 加载等能力。Pi 为第三方开源项目，其相关代码的版权归原作者及相应权利人所有。

## 组件与来源

本项目直接依赖 `@earendil-works/pi-coding-agent`，并通过该 SDK 引入以下 Pi 组件。下表版本依据当前 `package-lock.json` 及已安装包的元数据核对。

| 组件 | 版本 | 许可证 |
| --- | --- | --- |
| `@earendil-works/pi-coding-agent`（直接依赖） | 1.4.0 | MIT |
| `@earendil-works/pi-agent-core` | 1.4.0 | MIT |
| `@earendil-works/pi-ai` | 1.4.0 | MIT |
| `@earendil-works/pi-codemode` | 1.4.0 | MIT |
| `@earendil-works/pi-mcp` | 1.4.0 | MIT |
| `@earendil-works/pi-telemetry` | 1.4.0 | MIT |
| `@earendil-works/pi-tui` | 1.4.0 | MIT |

- 上游项目：[earendil-works/pi](https://github.com/earendil-works/pi)
- 版本许可依据：[Pi v1.4.0 LICENSE](https://github.com/earendil-works/pi/blob/v1.4.0/LICENSE)
- 上游版权声明：`Copyright (c) 2025 Mario Zechner`

## 许可与适用范围

上述 Pi 组件按 MIT License 使用。复制或分发这些组件的副本或实质性部分时，应保留其版权声明及许可声明；本项目随附下列英文原文。


## Pi MIT License 原文

以下为上游 v1.4.0 的许可原文；本文件的中文说明不替代英文许可条款。

```text
MIT License

Copyright (c) 2025 Mario Zechner

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
