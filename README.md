# KeyRoam

KeyRoam 是本地密码管理工具，提供 Windows 桌面程序和 Chrome、Edge 扩展。三个入口分别保存密码库，可通过加密的 `.keyroam` 文件手动互通。新建或修改主密码时至少需要 8 个字符。浏览器扩展支持按网站填写和确认保存登录记录。

## 0.1.0 轻量预览版

当前为未签名预览，建议先用虚构账号体验。[版本说明](docs/releases/0.1.0-preview-lite.md) · [使用与回退](docs/USER-GUIDE.md) · [测试结果](docs/validation/UI-LITE-V1.md)

- 在密码库中按 `Ctrl+K` 搜索。每页最多显示 24 条，输入页码后按回车跳转。从设置返回会恢复搜索和选中的账号。
- 默认关闭窗口后，右侧浮签显示 **K**。鼠标移入显示 **Key**，点击后恢复主窗口。仅浮签置顶。可在托盘菜单退出，或在设置中将关闭行为改为直接退出。自启默认关闭。
- 桌面 EXE 缩小 13.8%。本机万条合成库的进程树私有内存中位从 327.64 降至 272.71 MiB，工作集略有增加，解锁到首条详情慢约 0.3 秒。扩展运行文件增加约 5.8 KiB。

本地交付目录为 `release/0.1.0-preview-lite/`。运行 `desktop/KeyRoam.exe` 或在浏览器中加载 `extension/`。每个便携目录使用自己的 `keyroam-data`，新目录不会自动读取旧库。仓库只包含源码和说明，发行包和用户数据均已排除。

## 开发

需要 Node 22.20.0、pnpm 10.23.0；桌面另需 Rust MSVC、Microsoft C++ Build Tools 与 WebView2。版本和真实结果见 [环境验证](docs/validation/TASK-001.md)。

```powershell
pnpm install --frozen-lockfile
pnpm check
pnpm build:desktop
pnpm dev:desktop
```

扩展构建目录：`apps/extension/dist`。在专用测试浏览器 profile 的扩展管理页开启开发者模式，选择“加载已解压的扩展程序”。不要使用个人浏览器数据做开发测试。

桌面构建产物位于 `.tools/artifacts/keyroam.exe`。`node scripts/package.mjs` 会写入原 `release/0.1.0-preview/` 并生成 NSIS 安装器。需要保留旧版时，请使用独立可写目录试运行构建产物。轻量预览版只提供便携包和扩展包。

v1 文件协议已按独立向量冻结。当前验证范围和待验收项见[任务状态](docs/tasks.md)。
