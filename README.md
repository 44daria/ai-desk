# AI Desk — 多模态本地 AI 统一桌面指挥台

> **100% 本地运行 · 零遥测 · macOS / Windows 跨平台桌面端 + 轻量本地 HTTP/SSE 后端**  
> 统一调度你本机已登录的订阅 CLI（**Antigravity `agy` / OpenAI `codex` / Claude Code `claude` / 自定义 ACP 智能体**）与直连环境变量 **`GEMINI_API_KEY`** 的 Google Gemini 多模态图文流式接口。

---

## 核心特性

- **多引擎统一指挥 + 真实模型与思考强度选择器**
  - 原生支持 **`agy`**、**`codex`**、**`claude`**、**`Gemini API`（直读 `process.env.GEMINI_API_KEY`）** 及任意标准 **ACP（Agent Client Protocol）JSON-RPC 2.0** 扩展智能体。
  - Windows 端自动拆解 `.cmd` 包装脚本直调底层 `.exe` / `node <entry.js>`，彻底消除 `cmd.exe` 命令行长度与转义问题，支持 `-r <sessionId>` / `exec resume` 多轮续聊。
  - 输入框左下角内置**模型与思考强度选择器**（实时动态拉取各 CLI / Gemini API 现役模型与 `Low / Medium / High / XHigh` 档位）。
- **全引擎真实订阅额度监控（零模拟数据）**
  - 底部常驻 HUD、模型选择器内嵌进度条与独立 **「额度状况」** 面板：实时拉取 `agy usage --json`（5h / 7 天双窗口分组余量）、自动扫描 `~/.codex/sessions/**/*.jsonl` 最新会话与限流重置倒计时、`claude auth status` 登录状态及 `GEMINI_API_KEY` 直连状态。
- **原生多模态图文交互 + 一键保存到本地草稿**
  - 支持全窗口拖拽、剪贴板贴图（`Ctrl+V`）、PDF / 音视频 / CSV 预览、**应用窗口级截屏与红框标注**、语音输入、`/` 快捷命令、`@` 工作区文件引用。
  - 回复内置 **Mermaid 图表、KaTeX 公式、语法高亮、HTML/SVG 沙箱预览**。
  - 内置 **「保存到本地草稿」** 功能：支持一键将单条回复或整篇对话保存为 UTF-8 Markdown，并可选同步导出多模态附图到 `assets/` 目录；默认目录可通过环境变量 `AI_DESK_DRAFTS_DIR` 自定义（未配置时默认 `~/Documents/AI-Desk-Drafts`）。
- **多 AI 并行竞技场（Arena）& 同行交叉审稿（Peer Audit）**
  - 支持 2～3 个本地 AI 并行作答（含 Git Worktree / 临时副本**物理隔离并行改代码** + Diff 对比 + 一键晋升胜出者）与综合裁决。
  - 任意 AI 回复或当前 Git Diff 均可一键呼叫第二位**严格只读**的 AI 交叉挑刺，并一键发回修正。
- **8 视图右侧辅助工作台（Studio Drawer）**
  - 集成 **概览 / 审查（Git Diff + 非 Git 目录也能一键回滚的「时光机检查点」） / 文件（多模态阅读与在线编辑） / 终端 / 浏览器（隔离沙箱 `<webview>` + Artifact 预览） / 插件（`AGENTS.md`/`CLAUDE.md`/`GEMINI.md` 规则矩阵 + MCP 总览 + ACP 注册） / 子智能体 / 后台任务**。
- **内置本地轻量 HTTP + SSE 后端（`127.0.0.1:3845`）**
  - 桌面端启动时自动内嵌拉起，也可通过 `npm run server` 独立运行；支持在任意浏览器访问 `http://127.0.0.1:3845` 使用完整图文多模态 GUI，或直接调用 `POST /api/gemini/chat`（SSE）与 `POST /api/drafts/save`。
- **企业级桌面安全加固**
  - `sandbox: true` + `contextIsolation: true` + 严格 CSP + `aidesk-asset://` 白名单本地资源协议 + `path.relative` + `fs.realpathSync` 路径越界防护 + `<webview>` 访客沙箱锁定 + 原子写入防损坏。

---

## 安装与使用

### 方式一：直接下载安装包（推荐，支持 macOS & Windows）
前往 [GitHub Releases](https://github.com/44daria/ai-desk/releases) 下载对应系统安装包：
- **macOS (Apple Silicon M1–M4)**：`AI Desk-x.x.x-arm64.dmg`（双击拖入「应用程序」）
- **macOS (Intel)**：`AI Desk-x.x.x-x64.dmg`
- **Windows (x64)**：`AI Desk Setup x.x.x.exe`

> **macOS 首次启动提示**：
> 1. 因开源版本未附带 Apple 付费开发者公证签名，如首次打开提示“无法验证开发者”或“已损坏”，在终端运行一次即可放行：
>    ```bash
>    xattr -cr "/Applications/AI Desk.app"
>    ```
> 2. 从「应用程序」双击启动时，AI Desk 会自动同步 `~/.zshrc` 中的 `PATH`（Homebrew / npm / 本地 CLI）以及 `GEMINI_API_KEY`、`AI_DESK_DRAFTS_DIR` 环境变量。

### 方式二：源码运行与本地打包

需要 **Node.js 22+**：

```bash
# 1. 安装依赖
npm install

# 2. 启动桌面开发版（Vite + Electron）
npm run dev

# 3. 或仅启动本地轻量后端 + Web GUI（默认 http://127.0.0.1:3845）
npm run build
npm run server

# 4. 本地打包安装包（输出至 release/）
npm run pack:mac   # macOS (.dmg + .zip)
npm run pack:win   # Windows (.exe)
```

---

## 可选环境变量

| 环境变量 | 作用 | 默认值 |
| --- | --- | --- |
| `GEMINI_API_KEY` | 直连 Google Gemini 官方多模态 REST SSE 接口（替代停用的个人 Gemini CLI） | 空（未配置时回退检测本地 CLI） |
| `AI_DESK_DRAFTS_DIR` | 桌面端「保存到本地草稿」的默认输出目录 | `~/Documents/AI-Desk-Drafts` |
| `AI_DESK_PORT` | 本地轻量 HTTP/SSE 后端监听端口（严格仅绑定 `127.0.0.1`） | `3845` |

---

## 本地 HTTP / SSE 接口一览

| 方法与路径 | 说明 |
| --- | --- |
| `GET /` | AI Desk 生产构建多模态 Web GUI |
| `GET /api/health` | 服务健康状态、`GEMINI_API_KEY` 配置状态（不暴露密钥）、草稿输出目录 |
| `GET /api/gemini/models` | 动态拉取当前 `GEMINI_API_KEY` 可用的现役多模态模型列表 |
| `POST /api/gemini/chat` | Gemini 图文多模态流式对话接口（SSE，支持 `prompt`、`images`、`attachments`、`history`、`model`、`effort`） |
| `GET /api/quotas` | 并发拉取 `agy` / `codex` / `claude` / `gemini` 订阅额度与登录状态 |
| `POST /api/drafts/save` | 将 Markdown 与可选附图保存到本地草稿目录 |
| `GET /api/drafts/list` | 列出本地草稿目录中最近保存的文件 |

---

## 致谢与灵感

- 功能与多 CLI 编排架构参考了 [pingdotgg/t3code](https://github.com/pingdotgg/t3code)
- 暖白清爽浅色界面美学参考了 [lukilabs/craft-agents-oss](https://github.com/lukilabs/craft-agents-oss)

## License

[MIT](./LICENSE) © 2026 44daria
