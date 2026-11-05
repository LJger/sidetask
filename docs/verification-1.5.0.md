# SideTask 1.5.0 发布验证

## 发布内容

本次包含 AI 任务总结、自定义输出格式、Windows 加密密钥保存，以及窗口置顶保持改进。应用、安装包和浏览器预览版本统一为 1.5.0，继续使用 v3 数据格式。完整内容见 [发布说明](release-1.5.0.md)。

## 构建来源

发布产物从源码提交 `41b37d04de6195a611ff7f1397f7a19cc3f109cb` 的 Git 归档构建，使用本机 WSL Ubuntu 22.04 中的 Rust 1.98.1、cargo-xwin、Tauri CLI 2.11.4 与 NSIS。编译目标为 `x86_64-pc-windows-msvc`，启用 `custom-protocol`，使用锁定依赖离线构建和既有编译缓存。

本机工具链入口为 `/home/lj/.cache/sidetask-toolchain/bin/env.sh`，构建目录为 `/home/lj/.cache/sidetask-verify/release-1.5.0`，Cargo 产物目录为 `/home/lj/.cache/sidetask-verify/target`。便携程序在 NSIS 封装前复制，安装版使用同次编译程序封装。

## 已完成检查

- 本地 51 个 JavaScript 文件语法检查通过。
- 本地 88 项 JavaScript 测试通过，覆盖 AI 接口契约、流式响应、日期范围、任务筛选、输出格式和 Markdown 文本处理。
- 本地 Windows Chromium 环境的 49 项浏览器界面测试全部通过，覆盖 AI 设置保存、范围选择、生成、复制、错误处理、停止与格式恢复。
- Windows CI 中的语法检查、88 项 JavaScript 测试、Rust 格式检查和 Clippy 检查通过，Clippy 将警告视为错误。
- Windows CI 中的 29 项 Rust 测试通过，其中包含 8 项 AI 契约与设置持久化测试；首次 CI 的 49 项浏览器界面测试全部通过。
- WSL Windows x64 Release 编译和 NSIS 安装包生成通过。
- 安装版、便携版的文件版本与产品版本均为 1.5.0，各自生成 SHA-256 校验文件。

## CI 执行情况

[构建 42025319073](https://github.com/LJger/sidetask/actions/runs/42025319073) 的第一次执行通过所有代码检查和测试，Windows 原生 Release 编译成功；随后下载 NSIS 3.11 时收到 HTTP 504，未生成可下载的安装包。

第二次执行的代码检查与 29 项 Rust 测试通过，浏览器测试结果为 48 项通过、1 项失败：`sidebar.spec.mjs` 中的列表高度占比断言期望至少 0.65，实际为 0.633333。该用例在本地及第一次 CI 中通过；第二次执行及重试均失败，原因尚未确认。因此 CI 整体不能视为通过，本次改用已有 WSL 工具链完成发布构建。

## 桌面复验

使用正式便携版与匹配本机 WebView2 156.0.4314.58 的 EdgeDriver，在独立临时数据目录运行 `scripts/desktop-smoke.mjs`，进程以退出码 0 完成。已通过：

- 原生启动、版本号、独立数据目录与任务保存。
- 日／周／月、四个边缘及两种动态效果设置组成的 24 组收起展开检查，以及窗口边框检查。
- 失焦收起、草稿保护、并发保存、保存失败恢复和重复任务撤销。
- AI 设置与 Windows DPAPI 加密保存、流式响应、鉴权错误、断网错误、停止请求、自定义格式保存。
- 隐藏启动、任务和 AI 设置重启恢复，以及错过提醒的去重。

本次设置 `SIDETASK_TEST_NATIVE_DRAG=0`、`SIDETASK_TEST_FILE_DIALOGS=0`，未执行跨进程鼠标拖动与系统导入导出文件对话框自动化。测试使用本地模拟 AI 服务，未验证外部付费接口。安装升级流程、Windows 10、多显示器与不同 DPI、第三方全屏程序交互仍需对应实机验证。

## 发布文件

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `SideTask-Portable-1.5.0-x64.exe` | 3501568 | `c17d5e62ddd7faedcc88d5dc340da1c9aa9ab4da6f46baff3cd8e595779689b3` |
| `SideTask-Setup-1.5.0-x64.exe` | 1513361 | `14b91d23b9ad5e7c642e6aeafa0672a79d2033958ac57f8c3bfb2aa62aa1e1e7` |

安装版、便携版与各自的 `.sha256` 文件见 [GitHub 1.5.0 发布页](https://github.com/LJger/sidetask/releases/tag/v1.5.0)。本地文件位于 `release` 目录。
