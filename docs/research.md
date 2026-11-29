# KeyRoam 前期调研

- 版本：v0.4；日期：2026-11-29（Asia/Shanghai）；基线：KR-PLAN-2026-11-29。
- 适用范围：Chrome/Edge Manifest V3、Tauri 2 Windows、候选 libsodium.js；不是运行验收报告。
- 方法：web 工具未返回可用正文或引用 ID，改用 PowerShell `Invoke-WebRequest` / `Invoke-RestMethod` 只读访问官方文档、上游 GitHub API/源码及 npm 元数据。新框架复评未安装额外依赖，未访问真实账号；原工程的安装与运行状态见WORKLOG。
- 以下结果均为**静态审阅**；“官方支持某能力”不表示 KeyRoam 已在实际宿主中验证通过。前面对话中失效的网页引用不作为证据，以下实际 URL 是核对入口。

## R-001：当前标签页识别与按站记录需要不同权限生命周期

- 结论：`activeTab` 在用户调用扩展后临时允许访问当前标签页，可用于获取 URL 和按点击操作；不等于持续监听所有网站。按网站开启长期记录应研究 `optional_host_permissions` 与按站脚本注册/撤销。
- 官方来源：[activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)、[权限声明](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions)。
- 版本/日期：Manifest V3 文档，2026-11-29 读取；首版最低浏览器版本未选。
- 验证方式/结果：静态审阅，读取到官方权限语义；实际 Chrome/Edge 权限弹窗、授权范围和撤销后脚本行为未运行。
- 对方案的影响：域名置顶与点击填写可以按需授权；开启记录是额外的明确授权步骤。用户关闭记录时应停止采集并清理候选，不只隐藏 UI 开关。

## R-002：扩展后台休眠，解锁会话必须显式设计

- 结论：Chrome 通常在后台 Service Worker 空闲约 30 秒后终止它，内存全局变量会丢失；不能用轮询/保活掩盖设计问题。`storage.session` 保存于内存，浏览器重启、扩展重新加载/停用/更新时清空，默认不暴露给内容脚本；可作为会话候选，但不是保密保险箱。
- 官方来源：[后台生命周期](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)、[Storage API](https://developer.chrome.com/docs/extensions/reference/api/storage)。
- 版本/日期：2026-11-29 读取；页面现同时介绍 `chrome.*` 与较新 `browser.*` 支持，API 名称和最低版本在 P-002 按实际目标验证，不能直接使用最新文档中的最低要求作为现成兼容性承诺。
- 验证方式/结果：静态审阅取得生命周期和内存存储说明；休眠、重启、时钟变化、到期清除未运行。
- 对方案的影响：会话有绝对到期时间，每次敏感操作都检查；计划以仅可信扩展上下文可访问的会话密钥缓存解决弹窗关闭后的体验。原始主密码、整库明文不进入持久化缓存。定时清理只是辅助，不能依靠定时器准时触发来决定是否允许使用密钥。

## R-003：Tauri 包体优势与 WebView2 安装条件

- 结论：Tauri 用 Rust 与系统 WebView 承载网页界面；Windows 依赖 WebView2。官方安装文档区分下载引导器、嵌入引导器、离线运行时和固定运行时，不能只报告应用文件而忽略环境依赖。
- 官方来源：[架构](https://v2.tauri.app/concept/architecture/)、[Windows Installer](https://v2.tauri.app/distribute/windows-installer/)、[能力权限](https://v2.tauri.app/security/capabilities/)、[上游仓库](https://github.com/tauri-apps/tauri)。
- 版本/日期：Tauri 2 文档，2026-11-29 读取。GitHub API 返回仓库未归档，`pushed_at` 为 2026-11-28T16:11:42Z；这不是本项目选定版本或测试结果。
- 验证方式/结果：静态审阅。官方当日列出的额外体积约为离线 WebView2 安装器 127 MB、固定运行时 180 MB，属于上游示例，不是 KeyRoam 包体指标或承诺。
- 推断：在机器已具备 WebView2 时，A 比自带 Chromium 的路线更有利于应用包体；进程内存、启动时间和实际体积仍须测量。
- 边界：无产品服务器不自动保证一台全新离线 Windows 可以用小包完成所有运行时安装。建议输出“应用本体”和“完整离线交付依赖”两组数据。

## R-004：密码派生会有必要的内存峰值

- 结论：libsodium 的密码派生支持 Argon2id；其文档列举的交互参数基线使用 64 MiB 专用 RAM。主密码解锁的内存峰值应与锁定/待机资源分开，不为追求低数字随意弱化派生参数。
- 官方来源：[Password hashing / default function](https://doc.libsodium.org/password_hashing/default_phf)、[XChaCha20-Poly1305](https://doc.libsodium.org/secret-key_cryptography/aead/chacha20-poly1305/xchacha20-poly1305_construction)。
- 版本/日期：2026-11-29 读取；早期候选为 Argon2id v1.3 与 XChaCha20-Poly1305。当前 E-001 改为 Argon2id + WebCrypto AES-GCM 的待验证设计，原因见 R-011；参数尚未冻结。
- 验证方式/结果：静态审阅官方内存与参数说明；未测目标 Windows/Chrome/Edge 的解锁耗时、峰值或回落。
- 对方案的影响：固定并保存算法/参数标识，不能把会变动的库默认算法当成永久文件格式。解密前给不可信文件的 KDF 参数设置上限；使用成熟随机数和加密 API，完整性失败时不得输出或导入部分内容。

## R-005：候选加密包身份、维护和测试

- 候选包：`libsodium-wrappers-sumo`，与上游 `jedisct1/libsodium.js` 对应；SUMO 变体是否满足选定的密码派生、构建和 CSP 约束仍需宿主验证。
- 官方/上游来源：[README](https://github.com/jedisct1/libsodium.js)、[源码 package.json](https://github.com/jedisct1/libsodium.js/blob/master/package.json)、[包装器密码派生测试](https://github.com/jedisct1/libsodium.js/blob/master/test/pwhash.test.ts)、[原生上游测试](https://github.com/jedisct1/libsodium/tree/master/test/default)、[npm 元数据](https://registry.npmjs.org/libsodium-wrappers-sumo/latest)。
- 2026-11-29 实际结果：npm 返回版本 0.8.4，许可 ISC，依赖 `libsodium-sumo`；上游最新提交响应为 `1f541855af3ccacbdac9aa87199999eb68b730a2`，日期 2026-10-28T16:41:45Z，仓库未归档。核对了 `test/pwhash.test.ts`、AEAD 等测试文件存在；原生上游也有相应测试。
- 验证方式/结果：静态审阅包身份、仓库元数据和测试目录；**未运行测试**，未证明当前包适配本产品。根 `package.json` 的 `scripts.test` 返回空值，不能凭目录存在声称本地测试命令已就绪或 CI 正常。
- 供应链判断：官方上游维护、功能对口、有测试证据，适合进入候选；实施时锁定精确版本和传递依赖，核验构建资产来源、许可与已知公告。此次不安装任何包。
- 额外约束：[Chrome CSP](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy) 要求只加载打包资源；WASM 需匹配允许的 CSP。不能为了运行库开启任意字符串执行或远程代码。

## R-006：KDBX 候选不能仅凭知名格式直接选定

- 已访问但未取得正文的官方来源：[KeePass KDBX 4](https://keepass.info/help/kb/kdbx_4.html)，HTTP 返回验证页面标题“One moment, please...”。格式内容本轮未核实，不据此给出实现规范。
- 已核对上游：[keeweb/kdbxweb](https://github.com/keeweb/kdbxweb)、[包定义](https://github.com/keeweb/kdbxweb/blob/master/package.json)、[测试目录](https://github.com/keeweb/kdbxweb/tree/master/test)。
- 2026-11-29 实际结果：仓库未归档，package 版本 2.2.0、MIT 许可；最新提交响应为 `7601e45d2a437f35a7fa3d767164eab60bc05d42`，日期 2024-12-24T00:19:14Z；有浏览器和格式/加密测试，`scripts.test` 为 `npm run tests:node`。这些测试未运行。
- 结论：有复用价值，但相对调研日期较久未提交；不能把“未归档”当成持续维护充分，也不直接断言项目已废弃。若要求 KDBX，重新核对格式证据、发布状态、依赖安全和现成应用互通。

## R-007：Electron 的开发便利与运行时成本

- 官方来源：[Why Electron](https://www.electronjs.org/docs/latest/why-electron)、[Security](https://www.electronjs.org/docs/latest/tutorial/security)。
- 结论：Electron 结合网页技术、Node.js 和 Chromium；桌面运行时由应用分发，安全维护包含这些组件。主进程权限不能直接暴露给渲染层。
- 版本/日期与验证：2026-11-29 文档静态审阅，没有选定 Electron 版本或测包。
- 推断：与 A 使用系统 WebView 相比，随包运行时对安装体积更不利；本产品内存差异尚未知，不能套用他人测量。

## R-008：WPF 作为 Windows 原生备选

- 官方来源：[Microsoft WPF Overview](https://learn.microsoft.com/en-us/dotnet/desktop/wpf/overview/)。
- 结论：WPF 提供 Windows 桌面 UI、XAML 和 .NET 生态能力；对本项目意味着桌面与扩展至少维护两种语言和界面技术。
- 版本/日期与验证：2026-11-29 官方文档静态审阅；未选 .NET 支持版本、未评估加密绑定、未运行原型。
- 推断：可避免桌面 WebView，但是否更省资源取决于 .NET 分发、UI 和实现；必须重新测量。仅作为备选，不安装未经核查的绑定库。

## R-009：已排除的同机共享通道

- 官方来源：[Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)。
- 结论：浏览器可通过注册的本地宿主以标准输入输出通道通信，宿主需要安装和允许来源配置。
- 验证方式/结果：2026-11-29 静态审阅，未创建宿主或修改注册表。
- 当前适用性：D-008 已明确两端各自保存，首版没有采用此通道的必要。不得将此前共享库推荐继续当作用户决定。

## R-010：多网站登录记录与联合登录的边界

- 官方来源：[Bitwarden URI match detection](https://bitwarden.com/help/uri-match-detection/)、[1Password autofill behavior](https://support.1password.com/autofill-behavior/)、[QQ 互联 Authorization Code 流程](https://wiki.connect.qq.com/使用authorization_code获取access_token)。
- 2026-11-29 静态审阅：Bitwarden 提供 URI 与主机等匹配模式；1Password 明确支持单条登录记录的多个 website 字段，并组合各字段的匹配效果。QQ 互联说明第三方的 QQ 登录使用用户登录/授权及授权码流程。
- 对 KeyRoam 的建议与选择：采用多网站绑定，关联经用户确认，每站可覆盖登录名并共用该条密码；D-017 已确认。不同登录名的覆盖属于本项目选定的产品行为，不声称上述竞品均以同样方式实现。
- 边界：邮箱作为用户名不足以证明多个网站共用密码；第三方授权入口不应被自动登记为可填入 QQ 密码的网站。首版不借此扩展为自动完成 QQ OAuth 授权，也不预装未经核实的品牌域名白名单。
- 验证方式/结果：只读 HTTP 获取上述官方页面并静态检查相关正文；未运行 KeyRoam、竞品填表或真实 QQ 登录。网页填写仍须按 P-004 在测试页面验证。

## R-011：临时 KDF Worker 与 WebCrypto 的工程细化

- 官方来源：[Web Cryptography API](https://www.w3.org/TR/WebCryptoAPI/)、[libsodium 派生文档](https://doc.libsodium.org/password_hashing/default_phf)、[Argon2id 上游调用实现](https://github.com/jedisct1/libsodium/blob/master/src/libsodium/crypto_pwhash/argon2/pwhash_argon2id.c)、[Chrome CSP](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy)、[Storage API](https://developer.chrome.com/docs/extensions/reference/api/storage)。
- 2026-11-29 静态核对：WebCrypto 定义 AES-GCM 的 iv、additionalData、tagLength；libsodium 提供显式 Argon2id13 算法选择。上游 C 调用将 opslimit 作为时间成本、memlimit/1024 作为 KiB、parallelism 固定为 1；JS 参数需按字节传入内存限额。读取的是当日上游代码，TASK-003 还需核对最终锁定版本并产生独立向量。
- 设计推断：将 WASM 派生限制在可信 UI 创建的短期 Worker，日常加解密交给宿主 WebCrypto，有机会让后台不保留派生堆。该推断并不证明 Worker 退出后进程 RSS 立即下降；操作系统分配器、WebView 和浏览器缓存仍会影响测量。
- E-001/C-003 提议 AES-256-GCM、96-bit 随机 nonce、128-bit 标签、64 字节头 AAD，Argon2id13 64 MiB/3 次/1 lane。数字是待验证的格式草案；不称已经达到安全审计、低内存或兼容性要求。不得用两个共享同一错误的实现互测代替独立密码学向量。
- 验证边界：仅静态资料审阅，未加载 WASM、未验证 MV3 子 Worker/CSP、未测内存，P-001～P-003 仍未运行。

## R-012：开发环境清点与前置条件

- 官方来源：[Tauri Windows 前置条件](https://v2.tauri.app/start/prerequisites/)。文档要求 Rust、Windows C++ 构建工具和 WebView2；存在浏览器不等于 Rust 编译链可用。
- 2026-11-29 本机只读结果见 WORKLOG / W-007、W-009：Windows 11 Pro 10.0.22631 x64、约 15.9 GiB 可见内存，Chrome 158.0.8127.37、Edge/WebView2 158.0.4370.45；Node 22.20.0、npm 10.9.3、pnpm 10.23.0、Git 2.42.0.windows.1。
- rustc/cargo 在 PATH 与常规用户安装路径不可用；vswhere 存在但 C++ workload 完整性未检查。项目没有 `.git`，没有安装依赖、生成锁文件或运行构建。
- TASK-001 应重新核对版本、适用 AGENTS 与当前文件；在用户发出执行请求后准备所需工具，必要的系统级改动先具体说明。如果需要管理员权限/不可自动完成的安装，只阻塞相关部分，不能假称 Windows 构建已就绪。Git 初始化仍需用户同意，不是准备任务的隐含要求。

## R-013：权限模式、动态脚本与文档身份

- 官方来源：[Match patterns](https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns)、[Content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)、[Scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting)。
- 2026-11-29 读取的 match patterns 页面列出可选端口，省略时按通配端口处理；最低版本和 Chrome/Edge 一致性未验证。故不能拿“授权了某主机”当作只允许某端口；运行时始终核对完整 origin，若目标版本支持端口限定应限制授权请求。内容脚本隔离世界和文档身份能力也必须在目标浏览器核实。
- 动态注册、权限撤销与当前已注入脚本不是同一步；关闭记录还需停观察/清候选、后台再次拒绝提交。消息认证不能只看 extension ID：内容脚本和可信管理页来源应区分，具体路径/文档校验见 C-007。
- 验证边界：官方页面静态核对；未运行授权、撤销、跳转竞争或脚本隔离测试。

## R-014：WebView2运行成本与外观的区别

- 官方来源：[WebView2进程模型](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/process-model)。2026-11-29只读HTTP取得正文，说明进程组含browser、一个或多个renderer及GPU等辅助进程；仅隐藏窗口不是销毁controller。
- 项目源码：apps/desktop/src-tauri/src/main.rs创建WebviewWindow，client.ts持有TS Vault，packages/crypto/src/envelope.ts调用WebCrypto；外观由packages/ui的HTML/CSS负责。
- 推断：无WebView路线能去除这组浏览器依赖，但无法从官方进程模型推算本项目的节省数值；完整资源见validation/TASK-009.md，不能用磁盘上exe小就推断常驻小。

## R-015：Rust调用Win32

- 官方来源：[Microsoft windows-rs](https://github.com/microsoft/windows-rs)、[官方API文档](https://microsoft.github.io/windows-docs-rs/doc/windows/)。2026-11-29只读HTTP核对，微软维护的Rust绑定覆盖Windows API，包括UI和原始绑定；本项目已锁定windows-sys 0.61.2与windows-core 0.62.2。
- 适用性：可保留Rust工具链，使用Win32窗口/系统控件及托盘；API绑定不等于完整UI框架，需自行组织布局/主题/DPI与生命周期。没有运行新的完整原生UI原型，不宣称资源达标。

## R-016：Slint与WPF替代路线

- 官方来源：[Slint后端/渲染器](https://docs.slint.dev/latest/docs/slint/guide/backends-and-renderers/backends_and_renderers/)、[Slint许可](https://slint.dev/license.html)、[Microsoft WPF Overview](https://learn.microsoft.com/en-us/dotnet/desktop/wpf/overview/)。2026-11-29只读HTTP核对。
- Slint有独立软件渲染器（无GPU加速）及其他后端选项，适合作为无浏览器的现代UI候选；许可有GPLv3、Royalty-Free及商业方案，选择前需按实际分发方式核对条款，不把它写成无条件MIT项目。未选版本、未安装/付费、未运行。
- WPF是.NET上的Windows矢量UI框架，可利用图形硬件，未嵌入WebView的应用不需要WebView2；引入.NET的分发成本和资源仍需测试。静态事实不能代替KeyRoam内存测试。
- 本轮web工具未返回正文/引用ID；上述证据由官方HTTP读取取得，未生成不存在的网页引文。

## 验证边界（当前）

R-001～R-013保留最初规划调研时的事实与未验证状态；之后TASK-001～008及部分009/010已有真实运行证据，不能继续把整个项目写为“无代码/无构建/无测试”。当前任务与未覆盖项以tasks.md、validation和WORKLOG为准。R-014～R-016仅为框架复评；替代原型未运行。

## 首次调研时尚未核实或未运行（历史）

性能、真实两端互通、操作系统锁定事件、网站表单覆盖、安装/卸载行为、最低浏览器版本和目标地区发布渠道均未运行验证。当前没有产品代码、构建命令、测试命令或产品包。[test-plan.md](test-plan.md) 定义验证方法，[tasks.md](tasks.md) 管理执行状态；调研不是验收。web 工具本轮再次没有返回可用内容/引用 ID，上述来源仍以实际只读 HTTP 获取为证据，未伪造网页引用。
