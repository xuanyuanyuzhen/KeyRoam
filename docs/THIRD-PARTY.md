# 第三方依赖

版本由pnpm-lock.yaml和apps/desktop/src-tauri/Cargo.lock锁定。

- libsodium / libsodium.js 0.8.4 wrappers：ISC；Argon2id派生（固定v19/p1/64MiB/3），运行时无下载。
- Tauri/API 2.13.0、tauri-build 2.8.0：MIT或Apache-2.0；Windows WebView2宿主。
- 桌面 Argon2 0.6.0、zeroize 1.8.2：同一冻结Argon2id参数的原生派生及受控缓冲清零；具体许可随包附带。
- webview2-com 0.39.1、windows-core 0.62.2、windows-sys 0.61.2、sha2 0.11.2及Rust传递依赖：具体许可见随包RUST-DEPENDENCIES.json和LICENSES目录。
- Node、Vite、TypeScript、pnpm、Vitest、Playwright只用于开发/测试；不需要用户在运行便携程序时安装。
- WebView2为Microsoft独立运行时，电脑已有安装；不把它的体积算作KeyRoam程序本体。

项目自身的开源LICENSE尚未由用户选择。公开发布前需完成完整许可审阅、用户验收与分发方案；这里不代表已获开源发布授权。
