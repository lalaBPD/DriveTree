# DriveTree

> SourceTree 风格的 **Git + DVC + Google Drive** 桌面版本控制客户端 —— 代码与大文件统一管理，既支持 **纯 Google Drive 模式（零 GitHub/Gitee 依赖）**，也支持 **GitHub/Gitee + Google Drive 双轨模式**。

---

## 界面预览

| 深色模式（Dark Theme） | 浅色模式（Light Theme） |
| :---: | :---: |
| ![DriveTree Dark](docs/screenshots/drivetree-dark.jpg) | ![DriveTree Light](docs/screenshots/drivetree-light.jpg) |

---

## 核心特性

### 1. 两种云端工作模式（自由选择）
- **纯 Google Drive 模式（推荐个人 / 独立创作 / 私有资产）**
  - 无需注册或绑定 GitHub / Gitee。
  - **DVC** 将所有大文件按 MD5 内容寻址去重后上传至 Google Drive 仓库子目录 `files/md5/...`。
  - **Git 全量历史与轻量文本文件**（代码、配置、`.dvc` 指针、提交图谱）由 DriveTree 自动打包为 `_git/repo.bundle`，并在 Google Drive 同名文件中**原地原子更新**（保留同一云端 `fileId`，避免产生重复文件），完整支持多端拉取（Pull）、抓取（Fetch）与提交状态同步（`已推 Drive` / `未推送`）。
  - **从 Google Drive 一键克隆纯云端仓库**：支持扫描云端根目录下的 DriveTree 仓库（展示仓库名、Git 包体积与修改时间），自动下载 `_git/repo.bundle` 还原全部分支与提交历史、自动写入本地 `.dvc/config.local` 凭据（本机可一键复用已绑定仓库凭据），并联动 `dvc pull` 拉取全部大文件。
- **双轨模式（Git 远端 + Google Drive）**
  - 绑定 `origin`（GitHub / Gitee / GitLab）存放轻量代码、文档与 `.dvc` 指针；
  - 绑定 Google Drive 存放二进制大文件（模型权重、数据集、Blender 工程、视频素材等）；
  - 推送时强制遵循 **先上传 DVC 大文件、再执行 `git push`**，任一步失败自动中止以防出现断链指针。

### 2. SourceTree 风格可视化体验
- **多仓库标签页**：顶部支持同时打开并切换多个本地 Git/DVC 仓库，自动持久化标签页与主题偏好。
- **SVG 提交图谱（Commit Graph）**：清晰展示分支树形拓扑、`HEAD` / 分支标签、每次提交关联的 DVC 资产数量，以及每条提交的云端同步徽章（`已推 Drive` / `已推 Git` / `仅本地` / `未推送`），支持按同步状态筛选与关键词/SHA 搜索。
- **内置统一 Diff 查看器**：点击未暂存/已暂存文件或历史提交中的变更文件即可预览代码 Diff（二进制文件与 `.dvc` 指针文件自动识别并展示结构化提示）。
- **深色 / 浅色主题一键切换**：无边框自定义标题栏，内置流畅的暗夜与浅色视觉主题。

### 3. 智能大文件防呆拦截与批量转交 DVC
- 默认以 **50 MB**（可在「Google Drive 设置」中按仓库自定义）为大文件警戒阈值。
- 工作区中的超大文件自动置顶并高亮提示，支持单文件或「一键全部转交 DVC 追踪」，自动执行 `dvc add` 生成 `.dvc` 指针、更新 `.gitignore` 并将指针加入 Git 暂存区，防止误将大体积二进制文件提交进 Git 历史。
- 支持大列表筛选、仅看大文件过滤与分页加载，面对上千个文件变更依然流畅。

### 4. 按仓库名自动隔离 Google Drive 子目录 & 实时推送明细
- 只需在 Google Drive 中创建一个总根目录并粘贴链接/ID，DriveTree 会自动按当前仓库目录名创建云端子目录（例如 `<RootFolder>/<RepoName>`），在首次推送前自动校验并创建缺失的云端目录。
- 底部状态栏提供**实时推送明细弹窗（Push Details）**，按文件流式展示 DVC 大文件及 `_git/repo.bundle` 的上传状态（排队中 / 上传中 / 已上传 / 已跳过 / 失败）、耗时与累计同步体积。

### 5. DVC 大文件资产与本地空间管理
- 独立「DVC 大文件资产」视图：查看所有受管资产的 MD5、体积、关联的 `.dvc` 指针路径与本地缓存状态。
- 支持在切换分支或检出历史提交时**联动拉取恢复对应版本的大文件**，也支持对已同步到 Google Drive 的历史大文件执行**清理本地文件并保留云端副本**，释放本地 SSD 空间。

### 6. Windows 工程化深度优化
- **大批量操作不超限**：暂存与取消暂存自动按批次数量与命令行长度分片，避免大量文件下触发 Windows `ENAMETOOLONG`（32,767 字符限制）。
- **中文路径跨块不乱码**：底层命令执行器采用原始 `Buffer[]` 收集与 `StringDecoder('utf-8')` 流式解码，彻底避免 64 KB 管道分块切分多字节 UTF-8 中文路径导致的乱码报错。
- **原生无黑框一键启动器**：提供轻量 C# 编译生成的 `DriveTree.exe`（不弹窗、不依赖额外打包体积，直接拉起 Electron 主程序）。

---

## 云端存储结构

以仓库 `MyProject` 绑定 Google Drive 文件夹 `1AbCdEf...` 为例，纯 Google Drive 模式下的云端结构如下：

```text
Google Drive/
└── GitManager/                       # 你绑定的根目录（Folder ID）
    └── MyProject/                    # 按仓库名自动创建并隔离的子目录
        ├── _git/
        │   └── repo.bundle           # Git 全量分支与提交历史（原地更新，仅纯 Drive 模式生成）
        └── files/
            └── md5/
                ├── a1/b2c3d4...      # DVC 内容寻址去重存储的大文件实体
                └── 9f/8e7d6c...
```

---

## 环境要求

1. **Node.js** >= 20（附带 `npm`）
2. **Git**（建议 2.40+，Windows 下可直接使用 Git for Windows）
3. **Python** >= 3.10 与 **DVC Google Drive 插件**：

```bash
python -m pip install --prefer-binary "dvc[gdrive]"
```

> **Windows 环境常见兼容性提示**：若系统已安装较新版本的 `cryptography`（例如 >= 44），运行 `dvc push` 时可能会遇到 `pyOpenSSL` 报错 `AttributeError: module 'lib' has no attribute 'GEN_EMAIL'`。只需升级 `pyOpenSSL` 即可解决：
> ```bash
> python -m pip install --upgrade pyOpenSSL
> ```

4. **Windows 编译启动器（可选）**：如需编译 `DriveTree.exe`，需使用 Windows 自带的 .NET Framework `csc.exe`（位于 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`，Windows 10/11 默认内置）。

---

## 快速开始

### 1. 安装依赖并构建

```bash
git clone https://github.com/lalaBPD/DriveTree.git
cd DriveTree
npm install
npm run build:all
```

- `npm run build:all` 会依次构建：
  1. Electron 主进程与预加载脚本（`dist-electron/`）
  2. Vite + React 前端页面（`dist/`）
  3. 应用图标与 Windows 无黑框启动器（`build/icon.ico` 与根目录 `DriveTree.exe`）

### 2. 启动应用

- **推荐方式（Windows）**：构建完成后直接双击仓库根目录的 `DriveTree.exe`。
- **命令行启动生产版本**：`npm start`
- **开发调试模式（热重载）**：`npm run dev`

---

## Google Drive OAuth2 配置指南

虽然 DVC 内置了一套公共 OAuth 凭据，但公共配额极易触发 Google 限流（403/429）。**强烈建议为自己申请免费的个人 Google Cloud OAuth2 桌面凭据**：

1. 登录 [Google Cloud Console](https://console.cloud.google.com/)，创建一个新项目（例如 `DriveTree-Sync`）。
2. 在「API 和服务 → 库」中搜索并启用 **Google Drive API**。
3. 进入「API 和服务 → OAuth 同意屏幕」：
   - 用户类型选择 **外部（External）**；
   - 在 **测试用户（Test users）** 中添加你自己的 Gmail 地址（未添加测试用户会导致授权时提示 `403 access_denied`）。
4. 进入「API 和服务 → 凭据 → 创建凭据 → **OAuth 客户端 ID**」：
   - 应用类型选择 **桌面应用（Desktop app）**；
   - 创建后记录下 **Client ID** 与 **Client Secret**。
5. 打开 DriveTree → 点击工具栏 **「Google Drive 设置」**：
   - 在 **Google Drive 文件夹 ID 或完整链接** 中粘贴目标文件夹链接；
   - 填写云端自动创建的子目录名（默认自动填入当前仓库文件夹名）；
   - 认证模式选择 **自有 Google Cloud OAuth2 Client ID & Secret** 并填入凭据，点击保存即可。

> **安全说明**：Client ID、Client Secret 及 Service Account JSON 路径均只写入仓库本地的 `.dvc/config.local`（已被 `.dvc/.gitignore` 自动忽略），不会写入可提交的 `.dvc/config`，也不会上传到 Git 历史中。

---

## 项目结构

```text
DriveTree/
├── electron/
│   ├── main.ts                 # Electron 主进程、窗口生命周期与全部 IPC 编排（含纯 Drive 同步流程）
│   ├── preload.ts              # contextBridge 安全暴露 window.drivetree API
│   ├── types.ts                # 主进程与渲染进程共享类型定义
│   └── services/
│       ├── dvcService.ts       # DVC 命令封装、Google Drive URL/子目录管理、流式推送明细与 repo.bundle 同步
│       ├── gitService.ts       # Git 命令封装、分批暂存/取消暂存、同步状态计算与 bundle 导入导出
│       ├── runner.ts           # spawn(shell:false) 命令执行器、UTF-8 流式解码与 DVC 路径解析
│       └── store.ts            # 应用配置持久化（tabs / theme / customDvcPath）
├── src/
│   ├── App.tsx                 # 主应用状态管理、事件监听与多仓库工作台
│   ├── components/
│   │   ├── TitleBar.tsx        # 自定义标题栏、仓库标签页、Google Drive 绑定状态与主题切换
│   │   ├── Toolbar.tsx         # 拉取（Git+DVC）、推送（Git+DVC）、抓取、分支/合并与设置入口
│   │   ├── Sidebar.tsx         # 视图切换、本地分支管理、双轨/纯 Drive 远端面板与 DVC 概览卡片
│   │   ├── FileStatusView.tsx  # 工作区/暂存区变更、大文件拦截横幅、一键转交 DVC 与提交面板
│   │   ├── CommitGraphView.tsx # SVG 提交图谱、同步徽章筛选、版本检出与变更文件预览
│   │   ├── DvcAssetsView.tsx   # DVC 受管资产列表、云端按需拉取与本地空间释放
│   │   ├── DiffViewer.tsx      # 统一 Diff 语法高亮查看器
│   │   ├── StatusBar.tsx       # 实时任务进度条、推送明细按钮与可折叠命令行日志抽屉
│   │   └── Modals.tsx          # 添加仓库、新建/合并分支、Google Drive 设置与推送明细弹窗
│   └── utils/
│       └── graphLayout.ts      # 提交图谱拓扑连线与车道布局算法
├── launcher/
│   └── DriveTreeLauncher.cs    # Windows 原生静默启动器源码
├── scripts/
│   ├── dev.mjs                 # Vite + Electron 并发开发启动脚本
│   └── build-launcher.mjs      # 生成 64x64 图标并编译 DriveTree.exe
└── tests/
    ├── core.test.ts            # URL 解析、YAML 解析与提交图谱布局单元测试
    └── git-dvc-integration.test.ts # Git + DVC 集成测试（含大批量暂存、UTF-8 中文路径分块、bundle 同步）
```

---

## 开发与测试命令

| 命令 | 说明 |
| :--- | :--- |
| `npm run dev` | 启动 Vite 开发服务器并热启动 Electron |
| `npm run build` | 编译 Electron TypeScript 与 Vite 前端资源 |
| `npm run build:launcher` | 生成应用图标并编译 Windows `DriveTree.exe` |
| `npm run build:all` | 完整构建应用与原生启动器 |
| `npm start` | 构建后直接通过 Electron 运行 |
| `npm test` | 运行 `tests/*.test.ts`（覆盖单元测试与真实 Git/DVC 集成测试） |

---

## License

本项目基于 [MIT License](LICENSE) 开源。
