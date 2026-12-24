# KeyRoam

KeyRoam 是本地密码管理工具，提供 Windows 桌面程序和 Chrome、Edge 扩展。三个入口分别保存密码库，可通过加密的 `.keyroam` 文件手动互通。新建或修改主密码时至少需要 8 个字符。浏览器扩展支持按网站匹配账号并确认填写。

## 0.2.1 预览版

**下载地址**：[GitHub Releases · v0.2.1](https://github.com/xuanyuanyuzhen/KeyRoam/releases/tag/v0.2.1)（桌面便携 ZIP、扩展 ZIP 和安装器）

当前为未签名预览，建议先用虚构账号体验。[使用与回退指南](USER-GUIDE.md) · [第三方依赖说明](THIRD-PARTY.md)

- **桌面薄荷浮签**：默认关闭窗口（或托盘菜单“收起为书签”）后，程序收起为屏幕右缘的薄荷色小标签，显示当前账号数（锁定时显示锁图标）。标签支持上下拖动并记住位置；点最小化按钮仍会进入任务栏。
- **快捷取密面板**：点击小标签弹出悬浮账号面板，可直接「复制账号」「复制密码」，底部搜索框实时筛选。复制按钮不抢目标输入框焦点，复制后可回到网页直接 `Ctrl+V` 粘贴；面板之外的透明区域不拦截鼠标点击。再点标签、点 `×` 或按 `Esc` 收起面板，点「主窗口」恢复完整主界面。仅浮签置顶，不会遮住主窗口。
- **密码库与搜索**：在密码库中按 `Ctrl+K` 聚焦搜索，每页最多显示 24 条，输入页码后按回车跳转；从设置返回会恢复搜索和选中的账号。
- **浏览器扩展**：识别当前 HTTPS 网站并将匹配账号置顶，点击「填写」并二次确认后填入表单（不自动提交表单）；支持开启本站记录并在提交后确认保存。
- **托盘与自启**：托盘右键菜单可打开、收起、锁定或退出程序；设置中可配置关闭行为、开机自启（默认关闭）和闲置锁定时间。

普通用户请直接从上方 Releases 页面下载发行包；在本地运行 `node scripts/package.mjs` 会生成 `release/<版本号>/` 输出目录（该目录仅用于本地构建，不进入仓库）。仓库以 MIT License 开源（见 [LICENSE](LICENSE)）。

## 开发

需要 Node 22.20.0、pnpm 10.23.0；桌面另需 Rust MSVC、Microsoft C++ Build Tools 与 WebView2。

```powershell
pnpm install --frozen-lockfile
pnpm check
pnpm build:desktop
pnpm dev:desktop
```

扩展构建目录：`apps/extension/dist`。在专用测试浏览器 profile 的扩展管理页开启开发者模式，选择“加载已解压的扩展程序”。不要使用个人浏览器数据做开发测试。

桌面构建产物位于 `.tools/artifacts/keyroam.exe`。`node scripts/package.mjs` 会生成 `release/<版本号>/` 下的便携包、扩展包与 NSIS 安装器并输出 `SHA256.json`。扩展站点匹配回归可运行 `node scripts/test-sites.mjs`，桌面浮签隔离回归可运行 `node scripts/test-bookmark.mjs`。

v1 文件协议已按独立向量冻结。
