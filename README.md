<div align="center">

<img src="assets/icon.svg" alt="侧记 SideTask 图标" width="76" height="76">

# 侧记 SideTask

**安静待在桌面边缘的本地任务工具**

可自由摆放、闲置自动贴边收起，支持日／周／月视图、四套主题、分类与多标签、子任务、重复计划预览、到期提醒与 AI 任务总结。纯本地存储，无需账户。

`v1.6.0` &nbsp;|&nbsp; `Windows x64` &nbsp;|&nbsp; `Tauri + WebView2` &nbsp;|&nbsp; `本地优先 · 无需登录` &nbsp;|&nbsp; [MIT 协议](LICENSE)

[下载安装](#下载与运行) &nbsp;|&nbsp; [功能一览](#功能一览) &nbsp;|&nbsp; [AI 总结](#ai-任务总结) &nbsp;|&nbsp; [四套主题](#四套主题与阅读体验) &nbsp;|&nbsp; [快捷键](#快捷键) &nbsp;|&nbsp; [开发与打包](#开发测试与打包)

</div>

---

<div align="center">
<table>
  <tr>
    <td align="center" valign="bottom">
      <img src="docs/preview.png" alt="侧记 1.5.0 日视图" width="315"><br>
      <sub><b>日视图</b>（待办清单、快速添加与筛选）</sub>
    </td>
    <td align="center" valign="bottom">
      <img src="docs/settings.png" alt="侧记 1.5.0 设置界面" width="282"><br>
      <sub><b>外观与窗口设置</b>（主题、展开方式与透明度）</sub>
    </td>
  </tr>
</table>
<sub>注：文档中所有截图均使用独立演示数据，首次启动不会预置任务。</sub>
</div>

## 下载与运行

### 直接使用（Windows）

| 版本 | 下载链接 | 说明 |
| --- | --- | --- |
| **Windows 安装版（推荐）** | [SideTask-Setup-1.6.0-x64.exe](https://github.com/LJger/sidetask/releases/download/v1.6.0/SideTask-Setup-1.6.0-x64.exe) | 无需 Node.js；已有系统 WebView2 时直接安装，缺少时联网补装 |
| **Windows 便携版** | [SideTask-Portable-1.6.0-x64.exe](https://github.com/LJger/sidetask/releases/download/v1.6.0/SideTask-Portable-1.6.0-x64.exe) | 放到 Windows 本地目录即可运行，无需 Node.js |

完整发布文件与 `.sha256` 校验文件见 [1.6.0 发布页](https://github.com/LJger/sidetask/releases/tag/v1.6.0)，详细更新内容见 [1.6.0 发布说明](docs/release-1.6.0.md)。

> [!TIP]
> **升级提示**：从旧版本升级前请先保存未提交的草稿，并从系统托盘彻底退出旧版程序。1.6.0 沿用 v3 数据格式与原有用户数据目录，升级无需手动迁移。

### 从源码运行

需要 **Node.js 22.12+**、**Rust 1.98+（MSVC 工具链）** 以及 **Visual Studio C++ Build Tools**。在 Windows 本地目录执行：

```powershell
npm ci
npm start
```

也可以直接双击 `start-windows.cmd`。如果从 WSL 复制源码到 Windows，请不要复制 `node_modules`，在 Windows 中重新执行 `npm ci`。

---

## 功能一览

### 自由移动与四边停靠

- **自由摆放与自动贴边**：按住标题文字或标题栏空白处即可自由拖动，支持跨显示器移动。开启“自动停靠”后，切换到其他窗口会**立即开始**贴边和收起动画；收起途中重新获得焦点会自动取消收起。
- **40×40 DIP 数字把手**：四边统一采用简洁的数字把手，仅显示全部未完成父任务数量（`0`、`1–99` 或 `99+`）。单击展开，按住整个把手可沿边移动、换边或跨屏，松手自动吸附目标显示器的最近边缘。

<div align="center">
  <img src="docs/handle-pine.png" alt="松绿收起把手" width="36">&nbsp;&nbsp;
  <img src="docs/handle-mist.png" alt="雾蓝收起把手" width="36">&nbsp;&nbsp;
  <img src="docs/handle-sand.png" alt="暖沙收起把手" width="36">&nbsp;&nbsp;
  <img src="docs/handle-graphite.png" alt="石墨收起把手" width="36"><br>
  <sub>收起后的边缘数字把手（松绿 / 雾蓝 / 暖沙 / 石墨）</sub>
</div>

- **防误收保护**：拖动窗口、输入法组合输入、存在未保存草稿、执行保存或打开弹层时暂停自动停靠；保护结束后若窗口仍处于失焦状态，再立即收起。手动收起保留当前会话中的草稿（彻底退出前仍需保存）。
- **尺寸与多屏记忆**：日视图目标尺寸为 `420×850`，周／月视图为 `1120×850`，实际尺寸随显示器工作区自适应并避开任务栏。切换视图时浮动窗口保持中心、停靠窗口保持边缘；显示器变动时自动约束位置。把手在原显示器展开，托盘和全局快捷键在鼠标所在显示器展开。可通过“设置 → 窗口行为 → 重置窗口位置”回到主显示器右侧中间。
- **外观与动效定制**：
  - **展开方式**：“设置 → 外观 → 展开方式”提供 **滑入**（默认）、**淡入**、**弹出**、**展帘** 四种动效，支持连续反向操作并尊重系统“减少动态效果”设置。
  - **独立透明度**：支持分别调整 **面板透明度**（默认 `0%`，`0%–80%`，即时预览）与 **收起图标透明度**（默认 `20%`，`0%–80%`，悬停、键盘聚焦或拖动时恢复清晰）。
  - **窗口行为**：可开关自动停靠、窗口置顶（切到其他应用时自动保持层级并避让全屏窗口）与开机启动（仅 Windows 打包版可用，启动后保持收起）。按 `Alt+F4` 会收起侧栏，彻底退出请使用托盘菜单。

### 日、周、月视图与高效整理

| 视图 | 内容与操作 |
| --- | --- |
| **日** | 所选日期的任务清单，支持列表内完成、改期与展开子任务 |
| **周** | 周一至周日七列清单，点击日期或列内空白处选定新增任务的归属日 |
| **月** | 六周日历网格，点击日期或格内空白处选日；每格最多展示三项，“还有 N 项”展开当日清单 |
| **全部任务／全部待办** | 通过“更多视图”进入，随“显示已完成”开关同步切换 |
| **已完成** | 通过“更多视图”查看历史完成记录，支持重新打开 |

<div align="center">
  <img src="docs/week.png" alt="侧记 1.5.0 周视图与重复计划预览" width="100%">
  <sub><b>周视图</b>：周一至周日七列排期与虚线“预计”重复计划预览</sub>
</div>

- **连贯导航与默认视图**：支持上一周期、下一周期、“今天”按钮，以及点击日期标题快速跳转。日／周／月切换保留当前所选日期与筛选条件；可在“设置 → 视图与任务”中选择启动默认视图（记住上次视图／日／周／月／全部任务）；主动浏览其他日期时，跨午夜不会被打断。
- **快速添加、字数上限与草稿保护**：输入名称按 `Enter` 即添加，输入框与详情标题均实时显示 `当前/上限` 字数（上限默认 160，可在设置中调整为 20–500）；空白草稿自动继承所选日期、分类和标签，已有草稿不会被日期导航或筛选切换改写。保存到当前视图范围外时，提示目标日期并提供“查看”入口。
- **手动拖拽排序**：除重要优先、时间优先、最近创建外，支持在列表视图按住任务右侧手柄按钮上下拖动调整顺序（同分组内排序并自动切入持久化「手动排序」，也支持 `Alt+↑/↓` 微调），周／月日历同步按手动顺序呈现。
- **已完成与积压视图**：默认开启“显示已完成”，日／周／月、全部任务与未安排视图可同时浏览待办与已完成项（待办排在前面），并可在设置中配置“全部任务”仅显示当月已完成项（按实际完成时间）；开关持久化并与搜索共用；“逾期”始终仅显示未完成项，“已完成”独立视图始终保留全部历史记录。
- **全局与局部搜索**：支持在“当前视图”与“全部任务”（关闭“显示已完成”时为“全部待办”）之间切换，覆盖任务名称、备注、子任务以及分类与标签名称。
- **长列表与小屏适配**：日列表分批渲染，周视图每列首屏显示 50 条；小屏下内容区独立滚动，顶部导航与工具栏始终可用。

### 任务详情、分类标签与子任务

<div align="center">
<table>
  <tr>
    <td align="center" valign="bottom">
      <img src="docs/details.png" alt="侧记 1.5.0 任务详情" width="315"><br>
      <sub><b>任务详情</b>（日期时间、重复提醒、子任务与备注）</sub>
    </td>
    <td align="center" valign="bottom">
      <img src="docs/categories.png" alt="侧记 1.5.0 分类与标签管理" width="282"><br>
      <sub><b>分类与标签管理</b>（新建、改名、配色与统计）</sub>
    </td>
  </tr>
</table>
</div>

- **上下文内编辑**：点击任务或行空白处即可打开详情（日视图原地切换，周／月视图在右侧展开）。日期、时间与提醒集中配置，分类、标签、子任务与备注均可编辑，返回后保持原列表位置和筛选状态。
- **单分类 + 多标签**：每个任务归属一个分类、可挂载多个标签；筛选栏多选标签采用“同时包含”匹配。点击文件夹图标可管理分类与标签（新建、改名、选色、删除；删除分类后任务转为未分类，删除标签仅解除关联）。
- **单层子任务**：支持增删、改名、调整顺序与勾选。完成父任务会同步完成子任务；全部子任务勾选后仍需手动完成父任务。待办计数仅统计父任务；重要、时间与创建顺序排序在各日期内部生效。
- **明确提交与撤销**：详情中的完成状态随保存一并提交，按钮动态提示“保存并完成”或“保存并重新打开”。离开未保存详情可选择继续编辑、放弃或保存；完成和删除均提供 10 秒撤销入口，保存失败自动保留草稿。

### 重复任务、计划预览与到期提醒

- **不堆积的重复任务**：支持 **每天、工作日、每周、每月** 及可选结束日期。**完成当前实例后才生成下一次，同一系列始终只有一个未完成实例。**
  - 下一次沿原日历节奏计算，取晚于原计划日与完成当天的最近日期，自动跳过遗漏周期（例如 9 月 7 日的每日任务在 9 月 10 日完成，下一次为 9 月 11 日；每月 31 日遇短月落在月末，后续仍以 31 日为基准）。
  - 新实例继承分类、标签、备注、时间与提醒并重置子任务。编辑未完成实例影响后续安排，删除则终止系列；撤销完成会移除新实例（若新实例已被编辑则保留并提示冲突）；从历史重新打开会转为普通任务。
- **只读“预计”预览**：周／月日历会通过后台 Worker 提前推算可见范围内的后续重复安排，以虚线“预计”标识呈现——不写入任务文件、不计入待办、不发送提醒、与真实记录同日去重；点击可查看规则或直达编辑当前任务。
- **本地到期提醒**：设置日期和具体时间后，可开启 **准时、提前 15 分钟或提前 1 小时** 提醒（新提醒时间须在未来）。
  - 程序运行、收起或驻留托盘期间均可触发（彻底退出后不发送）；重启或系统休眠恢复时会合并提示错过的提醒，已触发记录持久化以避免重复通知。
  - 改期、完成或删除实时更新调度；点击系统通知会定位到对应任务（先保护未保存编辑）。若 Windows 通知设置或勿扰模式屏蔽横幅，应用内仍保留提示和查看入口。

### AI 任务总结

<div align="center">
  <img src="docs/ai-summary.png" alt="侧记 1.5.0 AI 任务总结" width="100%">
  <sub><b>AI 任务总结</b>：按日／周／月或自定义时间范围流式生成阶段复盘与后续建议</sub>
</div>

点击标题栏的星形按钮，即可让 AI 汇总指定时间段内的完成情况、未完成与逾期任务，并给出下一步建议：

- **灵活时间范围**：内置 **今天、昨天、本周、上周、本月、上月** 快捷预设，支持自定义起止日期（最长 366 天）；打开时自动对齐当前日历所显示的日、周或月。
- **流式输出与模板定制**：逐字生成，可随时停止并保留已生成内容，支持一键复制。内置“输出格式”模板（项目执行、科研助理、科研成果、日常科研），支持自由修改自动保存与一键恢复默认。
- **OpenAI 兼容接口**：在“设置 → AI 总结”填写接口地址、模型和 API Key，兼容 OpenAI、DeepSeek、通义千问及本地 Ollama 等 Chat Completions 接口（地址通常以 `/v1` 结尾，程序自动补全 `/chat/completions`；本地模型一般无需 Key）。
- **隐私与密钥保护**：默认仅发送所选范围内任务的名称、日期、分类、标签与子任务，勾选“包含备注”才附带备注；任务较多时自动精简细节。桌面版直接发起请求并自动遵循系统代理；API Key 通过 Windows 当前账户加密存储在数据目录的 `ai.json` 中，不写入任务备份，也不会暴露给前端界面。

> [!NOTE]
> 浏览器预览中的 AI 设置仅存于浏览器本地存储，受浏览器跨域策略限制通常无法直连外部接口，请在 Windows 桌面版中使用 AI 总结功能。

---

## 四套主题与阅读体验

内置 **松绿（Pine）、雾蓝（Mist）、暖沙（Sand）、石墨（Graphite）** 四套经过对比度验证的主题，并支持 **跟随系统**（浅色使用松绿，深色使用石墨）。在设置中选择即时生效并保存，切换主题保持窗口位置与当前草稿。

<div align="center">
<table>
  <tr>
    <td align="center"><img src="docs/themes/pine-day.png" alt="松绿主题" width="195"><br><sub><b>松绿 Pine</b></sub></td>
    <td align="center"><img src="docs/themes/mist-day.png" alt="雾蓝主题" width="195"><br><sub><b>雾蓝 Mist</b></sub></td>
    <td align="center"><img src="docs/themes/sand-day.png" alt="暖沙主题" width="195"><br><sub><b>暖沙 Sand</b></sub></td>
    <td align="center"><img src="docs/themes/graphite-day.png" alt="石墨主题" width="195"><br><sub><b>石墨 Graphite</b></sub></td>
  </tr>
</table>
</div>

<div align="center">
  <img src="docs/themes/graphite-month.png" alt="石墨深色主题月视图" width="100%">
  <sub><b>石墨主题 · 月视图</b>：六周日历网格与深色语义配色</sub>
</div>

- 应用图标以“记事页与侧边书签”为视觉元素，提供 SVG 源图、512px PNG、托盘图标及 16–256px 八档 Windows ICO；界面操作图标采用统一圆角线条并随主题适配配色。
- 日列表使用 14px 任务标题与清晰辅助信息，完成复选框拥有独立点击区域；“预计”与逾期等状态同时通过文字和图形表达，确保不同视觉条件下清晰可读。

---

## 快捷键

| 快捷键 | 操作 |
| --- | --- |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> | 全局展开／收起侧栏 |
| <kbd>Ctrl</kbd> + <kbd>N</kbd> | 聚焦快速添加输入框 |
| <kbd>Ctrl</kbd> + <kbd>F</kbd> | 打开搜索 |
| <kbd>Enter</kbd> | 添加任务或子任务；列表中焦点位于任务行时打开详情 |
| <kbd>Ctrl</kbd> + <kbd>Enter</kbd> | 在任务详情中保存 |
| <kbd>Esc</kbd> | 逐级关闭弹层、返回列表、关闭搜索，最后才收起侧栏 |
| <kbd>方向键</kbd> / <kbd>Home</kbd> / <kbd>End</kbd> | 在获得焦点的日／周／月标签间切换，或在任务列表中逐行移动 |

---

## 数据存储、备份与升级

- **数据路径**：Windows 数据默认保存在 `%APPDATA%\SideTask\tasks.json`，可通过“设置 → 数据与备份 → 打开数据文件夹”直达。安装版、便携版与源码版默认共享该用户数据目录（便携版不会把数据写入可执行文件旁）。
- **原子写入与容错**：每次保存均先写入临时文件再原子替换，同时保留上一份快照 `tasks.backup.json`；若原文件损坏会先独立归档再尝试从备份恢复。
- **平滑版本升级**：使用 **v3 数据格式**，首次读取旧版（v1／v2 或 Tauri 迁移前）数据时自动升级并保留原始副本（`tasks.v1-original.json`、`tasks.v2-original.json`、`tasks.pre-tauri.json`），后续保存绝不覆盖。旧版程序或遇到未知未来版本时会停止加载以避免误覆盖。
- **跨设备备份与合并**：导出备份使用 v3 格式；导入兼容 v1／v2／v3，按规则合并任务、分类和标签（同编号任务保留本地、同名分类标签复用、重复系列不产生第二个未完成实例），同时保留本机外观、窗口和启动设置。
- **容量与浏览器预览**：单条任务名称默认上限 `160` 字符（可在设置中自定义 `20–500`）、备注 `2,000` 字符、最多 `100` 个子任务，全库最多 `10,000` 条父任务，单次导入文件上限 `10 MB`。浏览器预览使用独立 `localStorage`，支持多标签页同步并拒绝过时覆盖；草稿仅在当前会话内保留。

---

## 开发、测试与打包

### 架构简述

界面完全使用原生 HTML／CSS／JavaScript，静态资源仅打包 `src` 与 `assets`。Rust（Tauri）后台串行处理任务状态、原子持久化、窗口几何与到期提醒，前端通过白名单 IPC 调用后台。浏览器预览保留同步的 JavaScript 领域模型，通过共享契约样例确保 JS 与 Rust 两套业务实现一致。安装包不包含 Node.js、Chromium、测试依赖或开发工具。

### 常用命令

```sh
npm ci                           # 安装依赖
npm run preview                  # 启动浏览器预览（http://127.0.0.1:4173）
npm run check                    # 检查全部 JavaScript 文件语法
npm test                         # 运行 JavaScript 单元测试
npm run test:native              # 运行 Rust 核心测试
npm run test:ui                  # 运行 Playwright 界面测试
npm run test:desktop             # 运行 Windows 桌面冒烟测试
node scripts/capture-preview.mjs # 生成全套文档演示截图（无预览服务时自动拉起临时服务）
```

> [!NOTE]
> Linux／WSL 可运行浏览器预览、JavaScript 测试与 Rust 核心测试；若需运行 Playwright，请先执行 `npx playwright install --with-deps chromium --only-shell`。桌面测试需在 Windows 上搭配匹配 WebView2 版本的 EdgeDriver，测试过程均使用独立临时数据目录，不会影响日常任务。

### Windows 桌面完整验证与诊断

准备对应版本的 EdgeDriver 并对构建产物执行实机验证（含原生鼠标拖动与多档 DPI 缩放）：

```powershell
$env:SIDETASK_EDGE_DRIVER = powershell -ExecutionPolicy Bypass -File scripts/setup-webdriver.ps1
powershell -ExecutionPolicy Bypass -File scripts/verify-windows.ps1 -Executable src-tauri/target/x86_64-pc-windows-msvc/release/SideTask.exe -NativeDrag -AllScales
powershell -ExecutionPolicy Bypass -File scripts/verify-windows.ps1 -Executable release/SideTask-Portable-1.6.0-x64.exe -Portable
```

- 原生鼠标测试会短暂移动光标并自动恢复原位，覆盖四边收起及面板外部的点击、滚轮、右键菜单与前台焦点。
- 测试环境变量：
  - `SIDETASK_TEST_NATIVE_NOTIFICATIONS=1`：触发一次真实系统通知并自动清除（默认由测试替身捕获）。
  - `SIDETASK_TEST_FRAME_STRESS=1`：运行窗口无边框回归长测，详见 [窗口边框验证记录](docs/verification-window-frame.md)。
  - `SIDETASK_DIAGNOSTICS=1`：排查窗口异常时开启，在数据目录生成 `window-diagnostics.jsonl` 记录窗口事件、耗时与错误（不含任务内容，上限约 1 MiB，重启覆盖，默认关闭）。

### 打包发布

```powershell
npm run build:portable # 构建便携版
npm run build:win      # 构建安装版与便携版
```

推荐在 Windows 本机或 Windows CI 中构建，产物与 `.sha256` 校验文件输出至 `release/` 目录。Rust 发布配置启用 LTO、体积优化与静态 C 运行库，无需用户额外部署 VC++ 运行库（当前未配置代码签名）。也支持在 Linux／WSL 中使用 `cargo-xwin` 与 NSIS 交叉构建，生成后仍需在 Windows 实机复验。

---

## 版本更新与验证记录

- **v1.6.0（当前）**：修复任务详情二次打开标题模糊与中文输入法偶发卡死无法添加任务的问题；新增启动默认视图设置、标题字数实时计数与自定义上限、列表按住手柄上下拖动排序，以及全部任务仅显示当月已完成筛选。详见 [1.6.0 发布说明](docs/release-1.6.0.md)。

<details>
<summary>查看 1.3 – 1.5.0 历史版本摘要、验证记录与设计文档</summary>

- **1.5.0**：新增 AI 任务总结（日期范围预设与自定义、流式生成/停止/复制、可保存自定义输出格式、OpenAI 兼容接口与 Windows 本机加密 API Key），并改进窗口置顶保持与全屏避让。见 [1.5.0 发布说明](docs/release-1.5.0.md)、[1.5.0 验证记录](docs/verification-1.5.0.md)。

- **1.4.1**：重整整体视觉与设置页分组，增加标签滑动指示与视图切换动效，保持 Windows 侧栏工具窗口样式以改善与 Chromium 程序的兼容性。见 [1.4.1 发布说明](docs/release-1.4.1.md)、[1.4.1 验证记录](docs/verification-1.4.1.md)。
- **1.4.0**：新增四种展开方式设置，完善勾选、行进出与弹层动效，提升渲染性能，新增行空白处打开详情、`Ctrl+Enter` 保存和方向键遍历列表。见 [1.4.0 发布说明](docs/release-1.4.0.md)、[1.4.0 验证记录](docs/verification-1.4.0.md)。
- **1.3.5**：首次显示前清除系统标题栏与边框样式并过滤样式重写，消除展开／收起时的系统边框闪现。见 [1.3.5 发布说明](docs/release-1.3.5.md)、[1.3.5 验证记录](docs/verification-1.3.5.md)、[窗口边框验证记录](docs/verification-window-frame.md)。
- **1.3.4**：新增面板透明度设置、默认开启“显示已完成”，优化日历交互并将窗口更新集中至 UI 线程执行。见 [1.3.4 发布说明](docs/release-1.3.4.md)、[1.3.4 验证记录](docs/verification-1.3.4.md)。
- **1.3.1 – 1.3.3**：新增收起图标透明度，优化收起窗口裁剪、拖动坐标、焦点恢复与连续反向操作时序。见 [1.3.3 验证记录](docs/verification-1.3.3.md)、[1.3.2 验证记录](docs/verification-1.3.2.md)、[1.3.1 验证记录](docs/verification-1.3.1.md)。
- **1.3.0**：迁移至 Tauri + 系统 WebView2，大幅缩减安装包体积，改用统一 40×40 DIP 数字把手与失焦即时收起。见 [迁移验证记录](docs/verification.md)。
- **设计参考**：界面排版与可读性复查记录见 [frontend-design 复查](docs/frontend-design-review.md)。
- **第三方兼容性说明**：代码审查无法确认 Edge 收藏夹或 Nexus 的偶发交互问题已完全消除，仍需在受影响的 Windows 环境中实机复验。

</details>
