# KeyRoam

首版实施中：Chrome/Edge Manifest V3 + Windows Tauri 2。各入口独立存储，手动加密文件互通，无产品服务器。

桌面、Chrome 和 Edge 各自保存密码库。新建密码库或修改主密码时，主密码至少需要 **8 个字符**。跨端使用时，可导出加密文件并在另一端导入。浏览器扩展支持按网站填写账号和确认保存登录记录。当前为未签名本机预览，建议先用虚构数据体验。详见[使用说明](docs/USER-GUIDE.md)。

本地打包后，打开 `release/0.1.0-preview/desktop/KeyRoam.exe` 即可使用便携版。安装器和扩展包位于 `release/0.1.0-preview/`。安装器默认安装到自身旁边的 `KeyRoam` 文件夹，桌面数据保存在程序旁的 `keyroam-data`。

默认关闭桌面窗口时，屏幕右侧会留下一枚显示 **K** 的书签。鼠标移入即平滑伸出并显示 **Key**，移出时收回，点击即可恢复主窗口。可从托盘菜单退出，也可在设置中选择关闭窗口时直接退出。开机自启默认关闭。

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
