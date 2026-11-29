# KeyRoam

首版实施中：Chrome/Edge Manifest V3 + Windows Tauri 2。各入口独立存储，手动加密文件互通，无产品服务器。

已实现独立密码库、管理/改密/恢复、加密导入导出、按网站填写与确认记录，以及桌面书签浮签/托盘。当前为未签名本机预览，资源标准与用户验收未完成；先用虚构数据体验。进度见[任务](docs/tasks.md)，恢复上下文见[WORKLOG](WORKLOG.md)，使用见[说明](docs/USER-GUIDE.md)。

桌面入口：`release/0.1.0-preview/desktop/KeyRoam.exe`。安装器与扩展包在同级目录；安装器默认装到自身旁边的KeyRoam文件夹，桌面数据保存在exe旁keyroam-data。点关闭默认收成侧边书签，托盘菜单真正退出，可在设置改回关闭即退出。开机自启默认关闭。

## 开发

需要 Node 22.20.0、pnpm 10.23.0；桌面另需 Rust MSVC、Microsoft C++ Build Tools 与 WebView2。版本和真实结果见 [环境验证](docs/validation/TASK-001.md)。

```powershell
pnpm install --frozen-lockfile
pnpm check
pnpm build:desktop
pnpm dev:desktop
```

扩展构建目录：`apps/extension/dist`。在专用测试浏览器 profile 的扩展管理页开启开发者模式，选择“加载已解压的扩展程序”。不要使用个人浏览器数据做开发测试。

桌面 `build:desktop` 生成正常release程序并保存到`.tools/artifacts/keyroam.exe`；`node scripts/package.mjs`生成本机预览包、NSIS目录安装器和许可证/摘要。NSIS需工作区.tools内版本，开发服务器仅在开发命令中使用；产品不含遥测/同步/远程字体或图标。

v1协议已按独立向量冻结。正式宿主证据见docs/validation；原生授权/托盘点击、真实Windows登录、缺WebView2环境和最终资源/用户验收仍需补齐，不将自动测试当最终验收。
