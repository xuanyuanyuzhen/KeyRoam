# TASK-001 环境与工程准备

- 日期：2026-11-29（Asia/Shanghai）；基线 KR-PLAN-2026-11-29；无 Git 初始化。
- 状态：DONE（G-001 满足）。以下只说明已执行的部分，不代表产品 AC 通过。

## 环境清点

| 项目 | 实际结果 |
| --- | --- |
| OS / CPU | Windows 11 专业版 10.0.22631 x64 / AMD Ryzen 7 5800H |
| 可见内存 | 16,625,724 KiB |
| Node / pnpm | 22.20.0 / 10.23.0 |
| Chrome | 158.0.8127.37 |
| Edge / WebView2 | 158.0.4370.45 |
| Rust/Cargo | PATH 与标准用户目录未找到 |
| C++ 工具链 | 官方 vswhere.exe -all -format json 返回 [] |

命令：Get-Command、Get-CimInstance Win32_Processor/Win32_OperatingSystem、浏览器可执行文件 VersionInfo、WebView2 Application 目录、vswhere。未读取个人浏览器 profile。

## 资料与范围

实际 HTTP 200 获取 Tauri prerequisites、Rust install、Microsoft Visual Studio command line parameters；npm registry 查询目标包版本与 engines。web 工具未返回可引用正文。待锁定具体依赖版本后记录到工程锁文件。

## 工程与浏览器结果

- pnpm install：PASS，6 个 workspace；pnpm-lock.yaml 已生成。TypeScript 6.0.3（满足 typescript-eslint <6.1.0）、Vite 8.4.0、Vitest 5.1.2、ESLint 10.16.0、Tauri CLI/API 2.13.0。
- pnpm check：PASS，typecheck/lint/2 项权限边界检查/build:extension。只证明最小工程，不是密码业务测试。
- Rust 1.100.1 / Cargo 1.100.1 已移入 .tools/cargo、.tools/rustup，fmt/clippy 组件可用；Cargo.lock 锁定 Tauri 2.13.0 / tauri-build 2.8.0。
- Chrome/Edge：专用 profile 在 .test-data/chrome、.test-data/edge。Playwright CLI 用 scripts/browser-*.json 启动；browser CDP Extensions.loadUnpacked 加载 dist，getExtensions 验证 enabled=true，ID fgbfoheinbogfmihdkfiffmgllbgdnfi。页面与真实 Service Worker 通信成功，显示 0.1.0；两浏览器控制台 0 错误 / 0 警告。
- 主题切换与关闭流光：PASS，两浏览器 computed animationPlayState=paused。Chrome reducedMotion=reduce 后 animationName=none。390px 界面无横向溢出。截图见 ../../output/playwright/；de-slop 前后截图以 de-slop-before/after 命名。
- 安装路径：Rust/pnpm/crates/target 集中 .tools；C++ 首次 C:\\BuildTools 安装后按用户要求官方卸载成功，正在 .tools/msvc 重装。Windows SDK 安装器原记录位置 E:\\Windows Kits\\10，属于系统共享组件，后续核对实际结果。
- 环境清点修正：vswhere 默认省略 Build Tools，应使用 -all -products '*'；单独 [] 不是缺失证明。
- 反例验证：临时把 host_permissions 改为 https://*/* 后 pnpm test 确实 1 FAIL / 1 PASS；finally 恢复文件后 2 PASS，不放宽检查。
- Windows 首次 cargo check 在 SDK 安装尚未完成时失败（LNK1181 kernel32.lib 缺失）；MSVC 路径已指向 .tools/msvc。等待安装完成后再复测，此次不算构建通过。

## 尚未运行

- Windows 构建与真实 WebView2 启动/退出 PASS；G-001 已满足，详见下节。
- 加密/会话/真实存储属于后续风险任务，未实现；不能把最小壳当作密码管理器。

## 最终环境与桌面结果

- Build Tools 17.14.45 / MSVC 14.44.35207 官方重装 .tools/msvc 完成，退出码 0、isComplete=1；SDK 共享位置 E:\Windows Kits\10。初次清点表仅为接手时快照。
- pnpm check:rust：PASS。图标缺失已补齐；PowerShell -- 转发已修复为 pnpm.cmd + 字符串参数。
- pnpm build:desktop：PASS，release 编译 2m25s，.tools/target/release/keyroam.exe 3,185,664 bytes。此为未签名工程壳，不是安装包。
- pnpm test:desktop：PASS；真实 WebView2 158.0.4370.45，Rust runtime_version、深浅主题、暂停流光正常；通过原生 CloseMainWindow 退出码 0，控制台无错误/警告。脚本仅该子进程设置测试调试端口，profile .test-data/webview-smoke。证据 output/desktop-smoke/results.json 与截图。
- pnpm test:e2e：Chrome 158.0.8127.37、Edge 158.0.4370.45 均 PASS，控制台 0 问题；证据 output/host-smoke/results.json。
- 已关闭此前手动 CLI 测试浏览器；未操作个人浏览器。
- 不覆盖加密/密码管理/安装器/资源验收，相关任务仍未完成。
