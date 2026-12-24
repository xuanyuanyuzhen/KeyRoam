# 第三方依赖

KeyRoam 本体以 MIT License 开源（见仓库根目录 LICENSE 文件）。版本由 pnpm-lock.yaml 和 apps/desktop/src-tauri/Cargo.lock 锁定。

- libsodium / libsodium.js 0.8.4 wrappers：ISC 许可；Argon2id 派生（v19 / p1 / 64MiB / ops=3），运行时无下载。
- Tauri / @tauri-apps/api 2.13.0、tauri-build 2.8.0：MIT 或 Apache-2.0 许可；Windows WebView2 宿主。
- Rust crates（argon2 0.6.0、zeroize 1.8.2、webview2-com、windows-core、windows-sys、sha2 及传递依赖）：具体许可见发行包附带的依赖清单与许可汇总文本（KeyRoam-DEPENDENCIES.json、KeyRoam-LICENSES.txt）。
- Node、Vite、TypeScript、pnpm、Vitest、Playwright 仅用于开发构建，运行便携程序无需安装。
- WebView2 为 Microsoft 独立运行时，通常已随 Windows 安装，不计入程序本身体积。
