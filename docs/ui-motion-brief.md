# KeyRoam · UI 与动画技术简报（历史基线）

> 此文记录 `5c93624` 时的布局、交互和代码行号。当前界面、浮签行为及资源指标请查看[轻量版验证记录](validation/UI-LITE-V1.md)。

2026-12-02 · 代码基线 `5c93624c6bff0639625bbd42e310617a8e9d2ee5` · 适用于 Chrome / Edge 扩展及 Windows 桌面预览版 0.1.0。

范围沿两个正式应用的入口追踪到共享 UI、扩展徽标、桌面浮签及原生窗口。仓库另有独立构建的风险实验页和 NSIS 安装向导，两者分别使用实验 CSS 和安装器原生页面。[实验页样式](../experiments/risk/src/style.css) · [安装向导](../scripts/installer.nsi#L9)

**评审切入点**　扩展里，匹配账号能排到第一位，但选中行与普通行的静止背景相同。在 390 × 520 CSS px、8 个匹配账号的样本里，首个账号的“填写到当前网站”按钮位于视口顶端下方约 651px。两处都出现在“确认账号 → 填写”的高频路径上。测量条件见第 4 节。

## 1. 项目定位与核心交互流程

KeyRoam 面向需要在本机管理多站点账密的用户，提供 Chrome / Edge Manifest V3 扩展和 Windows Tauri 2 桌面应用，三个入口各自保存密码库，通过 `.keyroam` 加密文件手动互通。浏览器里的常用路径是打开工具栏弹窗 → 创建或解锁 → 选中与当前 HTTPS origin 匹配的账号 → 确认目标字段并填写，或直接复制登录名、密码。桌面常用路径是打开主窗或点击右侧浮签 → 解锁 → 搜索并选中账号 → 复制或编辑，关闭时默认收回浮签。[扩展入口](../apps/extension/public/manifest.json#L6) · [账号匹配与排序](../packages/vault/src/vault.ts#L157) · [详情操作](../packages/ui/src/app.ts#L168) · [桌面窗口](../apps/desktop/src-tauri/src/desktop.rs#L52)

| 可见界面 | 入口与内容 |
| --- | --- |
| 扩展工具栏弹窗 | `popup.html` 挂载共享密码库，解锁后显示新增、管理页、设置、锁定。存在站点上下文时显示来源、关联或填写、本站记录开关。启用记录后可手动保存当前表单，提交产生的待确认项也出现在这里。[弹窗判定](../packages/ui/src/app.ts#L43) · [工具栏与记录区](../packages/ui/src/app.ts#L124) |
| 扩展完整管理页 | 工具栏的“管理页”调用 `openOptionsPage()` 打开 `index.html`。同一套组件将“管理页”按钮换成导入、导出。站点操作依赖获取活动标签页的有效 origin，管理页自身作为活动页时通常走普通管理流程。[管理入口](../apps/extension/src/background.ts#L96) · [活动页判断](../apps/extension/src/sites.ts#L8) |
| 桌面主窗口 | 侧栏含密码库、设置、锁定、主题和流光。设置与锁定在解锁后显示。“密码库”按钮会关闭对话框并把焦点送回主区，设置在原生 HTML 对话框中打开。[外壳](../packages/ui/src/shell.ts#L7) · [侧栏行为](../packages/ui/src/app.ts#L48) |
| 两端共享的主区状态 | 创建库、解锁、需要恢复、读取失败与重试。解锁后是工具栏、搜索、账号列表与详情。空库与搜索无结果有不同标题和操作提示。选中行显示登录名、默认掩码的密码、网站关联、备注和编辑/删除操作。[门页](../packages/ui/src/app.ts#L91) · [列表与详情](../packages/ui/src/app.ts#L142) |
| 两端共享的对话框 | 新增账号、编辑账号、删除账号、设置、修改主密码、恢复上一个副本、导入加密文件、确认导入与逐项冲突比较。弹窗入口通过完整管理页使用导入/导出。导出直接触发文件下载。桌面设置额外分出关闭行为与自启。[维护与设置](../packages/ui/src/app.ts#L222) · [恢复及文件互通](../packages/ui/src/app.ts#L272) |
| 扩展专用确认界面 | “关联当前网站”可覆盖本站登录名。“确认填写”可选字段组，填写后由用户提交。“确认保存登录”可另存、更新、丢弃或稍后处理。工具栏图标可显示待确认数量。开启记录还可能出现浏览器自身的站点授权提示。[三个确认流程](../packages/ui/src/app.ts#L190) · [权限请求](../apps/extension/src/client.ts#L31) · [徽标](../apps/extension/src/capture.ts#L55) |
| 桌面浮签与系统托盘 | 同一主窗切成屏幕右侧的 显示 K 的半透明书签，移入显出 Key，点击还原并置顶。托盘左击打开，菜单有打开、收起、锁定、退出四项。设置可将关闭改为直接退出。[浮签组件](../apps/desktop/src/bookmark.ts#L3) · [原生托盘](../apps/desktop/src-tauri/src/desktop.rs#L230) |

`mountShell` 含“开发预览”的扩展模板。同一次 `mountVault` 调用立即清空 `main` 并挂载密码库。正式入口可达的独立故障提示是“扩展后台未连接”或“桌面运行环境未连接”。应用源码未定义路由式 Tab、全局快捷键提示层或插入目标网页的可视浮层。[壳模板](../packages/ui/src/shell.ts#L21) · [挂载](../packages/ui/src/app.ts#L25) · [扩展入口](../apps/extension/src/main.ts#L5) · [桌面入口](../apps/desktop/src/main.ts#L9) · [网页脚本](../apps/extension/src/content.ts)

## 2. 技术栈与关键依赖

| 层 | 代码中采用的方案 |
| --- | --- |
| 构建 | pnpm `10.23.0` workspace，TypeScript `6.0.3`，Vite `8.4.0`，两端构建目标 `es2022`。版本取自仓库清单。[根清单](../package.json#L26) · [桌面构建](../apps/desktop/vite.config.ts#L3) · [扩展多入口](../apps/extension/vite.config.ts#L4) |
| 视图与组件 | `@keyroam/ui` 是项目自己的共享包。外壳使用模板字符串，业务界面通过 `createElement`、`textContent`、`append`、`replaceChildren` 构造。表单、按钮、`dialog.showModal()`、复选框及下拉框均为浏览器原生控件。生产 UI 清单未声明 React、Vue 或第三方组件库。[UI 包](../packages/ui/package.json#L6) · [DOM 构造](../packages/ui/src/app.ts#L16) |
| 浏览器与桌面宿主 | 扩展使用 `chrome.*`、MV3 Service Worker、content script。桌面用 Rust `tauri = 2.13.0`（`tray-icon`）、`webview2-com = 0.39.1`、`@tauri-apps/api 2.13.0`，浮签边界由 Windows API 设置。[扩展清单](../apps/extension/public/manifest.json#L2) · [桌面 JS 依赖](../apps/desktop/package.json#L7) · [Rust 依赖](../apps/desktop/src-tauri/Cargo.toml#L10) |
| 样式与图标 | 普通全局 CSS、CSS 自定义属性、属性选择器、Flex、Grid 和媒体查询。扩展只导入 `style.css`。桌面按共享 → `desktop.css` → `bookmark.css` 的顺序加载。清单未声明 Tailwind、CSS Modules、CSS-in-JS 或图标包。UI 使用文字和 CSS 绘制的 K 标记。系统托盘使用应用自带图标。[扩展样式入口](../apps/extension/src/main.ts#L1) · [桌面样式入口](../apps/desktop/src/main.ts#L4) · [托盘图标](../apps/desktop/src-tauri/src/desktop.rs#L235) |
| 动效 | CSS `@keyframes` 与 `transition` 负责插值。浮签读取 Web Animations API 的 `getAnimations()` 和 `finished`，再经 Tauri IPC 改宿主边界。正式入口没有引入 Framer Motion、GSAP、AutoAnimate 或 spring 实现。[共享样式](../packages/ui/src/style.css#L38) · [浮签时序](../apps/desktop/src/bookmark.ts#L20) |

## 3. 现有视觉设计规范与布局现状

### 配色、材质与控件

三个入口 HTML 都显式以深色开始。挂载时读取各入口存储环境里的 `localStorage.theme` / `motion`，无偏好时取 `dark` / `on`。浅色由 `data-theme="light"` 覆盖，流光按钮文案与 `aria-pressed` 同步。浮签模式将根背景改成透明、`color-scheme` 改成 `dark`，书签本体始终用自己的渐变与深色文字。[主题初始化与保存](../packages/ui/src/app.ts#L25) · [浮签颜色](../apps/desktop/src/bookmark.css#L1)

| CSS 变量 / 用途 | 扩展深色 | 扩展浅色 | 桌面深色 | 桌面浅色 |
| --- | --- | --- | --- | --- |
| `--bg` 底色 | `#12191f` | `#e6e8ee` | `#11171d` | `#f5f7f9` |
| `--text` 正文 / `--muted` 辅文 | `#eef2f3` / `#becbd0` | `#222d39` / `#4d5d6b` | `#eef2f3` / `#a8b7c5` | `#202d39` / `#536575` |
| `--accent` 主操作、焦点、状态 | `#b6ebdf` | `#236558` | `#b6ebdf` | `#236558` |
| `--surface` / `--line` | `rgb(32 43 52 / 60%)` / `rgb(225 241 244 / 24%)` | `rgb(255 255 255 / 48%)` / `rgb(255 255 255 / 75%)` | `#1c2731` / `#3c4d59` | `#e9eff2` / `#a4b4bf` |
| 输入底 / 分隔线 / 选中底 | 输入为 `--bg` 70% 与透明色混合 | 同左，取浅色底 | `#18212a` / `#2d3b46` / `#293e47` | `#fff` / `#cfdae1` / `#d4e8e2` |

- **扩展玻璃。** 固定的 `.ambient` 以薄荷 `#66cdb7`、淡紫 `#a8a4dd`、暖桃 `#ddb59f` 三个静态径向渐变透色。`.glass` 用 `blur(12px) saturate(120%)`、1px 边、24px 圆角、`0 14px 36px var(--shadow)` 和 1px 内高光。阴影深/浅色分别为 25% / 12%。缺少 `backdrop-filter` 支持时回退到 `--bg`。桌面主区移除模糊、阴影、边框和圆角，侧栏为混入 5% 薄荷色的 165° 渐变。[共享主题与玻璃](../packages/ui/src/style.css#L1) · [桌面覆盖](../apps/desktop/src/desktop.css#L36)
- **文字与密度。** 扩展用 `Segoe UI / Microsoft YaHei / sans-serif`，品牌 26px、650，主标题 26px、600、行高 1.35，密码库工具栏标题和二级标题 18px，字段及账号标题 14px，按钮与提示 12px。段落行高 1.85。桌面中文回退换为 `Microsoft YaHei UI`，根字号 14px，标题 22/18px，辅助信息 12px，段落行高 1.6。按钮最小高 32px，输入/选择最小高 36px。[共享排版](../packages/ui/src/style.css#L34) · [桌面排版](../apps/desktop/src/desktop.css#L25)
- **控件与弹层。** 共享按钮前段写 18px 圆角，后段同一选择器覆盖成实际的 8px。桌面再覆盖成 6px。共享输入为 8px 圆角、内距 11px 12px，桌面为 6px、8px 10px。共享对话框宽 `min(640px, calc(100vw - 32px))`，最大高 `calc(100vh - 40px)`，18px 圆角、28px 内距、`0 18px 60px` 阴影，遮罩 `rgb(5 12 19 / 65%)`。桌面对话框最大宽 560px、10px 圆角、24px 内距。`.danger` 深/浅为 `#f0a8a1` / `#9b332c`，应用于删除按钮。[共享控件](../packages/ui/src/style.css#L63) · [共享弹层](../packages/ui/src/style.css#L94) · [桌面弹层](../apps/desktop/src/desktop.css#L84)

### 布局和断点

| 宿主 / CSS 视口 | 实际布局 |
| --- | --- |
| 扩展管理页，常规宽度 | `#app` 居中，最大宽 920px、内距 30px 36px。`.vault-main` 解除通用 `main` 的 680px 限宽。创建/解锁区最大宽 440px。解锁后内容面板最小高 500px。搜索在两栏之上，列表/详情为 `minmax(180px, 1fr) minmax(0, 1.6fr)`，间距 28px。列表可滚动，最高 600px。[共享布局](../packages/ui/src/style.css#L58) |
| 扩展窄页与弹窗 | ≤600px 改单列、间距 24px、列表限高 240px，冲突比较改单列。凭据输入独占一行。≤500px 品牌缩至 18px，一般页面内距 20px。弹窗根节点单独设宽 390px、最小高 520px，外层和玻璃面板均为 16px 内距。520px 是最小值，实际浏览器弹窗高度可变。[断点及弹窗](../packages/ui/src/style.css#L94) · [小屏品牌](../packages/ui/src/style.css#L56) |
| 桌面宽窗 | 配置初始 1000 × 760、最小 380 × 540（逻辑尺寸）。宽视口为 176px 侧栏 + 剩余内容。主区内距 24px，门页最大宽 360px。账号两列为 `minmax(180px, .85fr) minmax(0, 1.35fr)`，零列间距，以 1px 分隔。搜索在左列，列表和详情各自滚动，账号行最小高 64px。[窗口配置](../apps/desktop/src-tauri/tauri.conf.json#L13) · [桌面内容](../apps/desktop/src/desktop.css#L49) |
| 桌面中、窄窗 | ≤800px 侧栏变 144px，主区内距 20px，工具栏标题与操作纵向排，列表/详情改为 `minmax(160px, .9fr) minmax(0, 1.1fr)`。≤680px 导航移到顶部，列表置于详情上方、限高 160px，详情随主区滚动。桌面 `body` 高 100vh、禁外层滚动。断点判断使用 WebView 的 CSS 视口宽度。[两档覆盖](../apps/desktop/src/desktop.css#L92) |
| 右侧浮签 | 原生宽 36 或 64、高 72 个逻辑单位，乘显示器缩放因子后取整，固定右边缘。顶端位于工作区剩余可用高度的 40%。内部色带右对齐，左上圆角 6px，底边以 `clip-path: polygon(0 0, 100% 0, 100% calc(100% - 9px), 0 100%)` 截斜，仅露书签左段。[锚点与尺寸](../apps/desktop/src-tauri/src/desktop.rs#L72) · [色带](../apps/desktop/src/bookmark.css#L9) |

## 4. 现有动画与微交互清单

### 有时间插值的效果

| 场景 / 触发 | 元素、属性与参数 | 实际行为 |
| --- | --- | --- |
| 扩展玻璃面板 · 持续 | `.glass::before`，顶部 1px，两端各缩进 24px。静态 90° 渐变。`animation: gleam 7s ease-in-out infinite alternate`，关键帧仅改 `opacity: .4 → 1`。 | 一次变亮 7s，一次变暗 7s，完整往返 14s。背景色斑、渐变位置、模糊半径均固定。[规则与关键帧](../packages/ui/src/style.css#L45) |
| 桌面内容区 · 持续 | `.desktop-content::before`，顶部 1px，左右贴边，薄荷 → 淡紫 → 透明，共用同一个 `gleam`、时长和曲线。 | 主面板自身的 `::before` 被隐藏，桌面只绘制内容区顶线。浮签模式隐藏整个 `#app`。[桌面流光](../apps/desktop/src/desktop.css#L49) · [浮签显示条件](../apps/desktop/src/bookmark.css#L1) |
| 按钮 · 移入、移出及其他背景色变化 | 共享 `button` 声明 `transition: background-color 120ms ease`，默认延迟 0。普通 Hover 的目标背景为 `color-mix(in srgb, var(--surface), var(--mint) 12%)`。桌面侧栏导航和底部按钮的 Hover 取 `--selected`。 | 只有前后计算背景色不同时才可见过渡。`button.primary` 覆盖共享 Hover，深色实测主按钮悬停前后均为 `rgb(182, 235, 223)`。桌面账号选中也随背景切换至 `--selected`，同时立即加 1px 内描边。没有专门的 `:active` 样式、按压缩放或位移。[共享按钮](../packages/ui/src/style.css#L38) · [主按钮覆盖](../packages/ui/src/style.css#L69) · [桌面导航](../apps/desktop/src/desktop.css#L39) · [选中行](../apps/desktop/src/desktop.css#L72) |
| 桌面浮签本体 · 悬停 / 键盘聚焦 | `.bookmark-ribbon` 的 `width: 50vh → calc(100vh * 64 / 72)`，`opacity: .38 → .92`。两个属性均为 `200ms cubic-bezier(.22, .68, .2, 1)`，零延迟。 | 右端固定，左端伸出。高度来自固定高宿主，宽度按视口高度换算，兼容原生逻辑单位与 CSS px 的比例差异。移出反向，途中重入可反转。[浮签 CSS](../apps/desktop/src/bookmark.css#L9) · [事件](../apps/desktop/src/bookmark.ts#L19) |
| 浮签文字 · 与本体同步 | `.bookmark-suffix` 只包裹 `ey`。`max-width: 0 → 2ch`，`opacity: 0 → 1`，`overflow: hidden`，同一 `--slide`，零延迟。 | K 始终在色带里。鼠标进入或键盘焦点可见时伸出。移出但仍有键盘焦点时保持。失焦时考虑悬停，窗口失焦或页面隐藏时要求收回。[后缀 CSS](../apps/desktop/src/bookmark.css#L20) · [事件分支](../apps/desktop/src/bookmark.ts#L35) |

**浮签的两层时序。** `peek(true)` 先改 `data-extended`，随即排队调用 `desktop_peek` 预留原生空间。`peek(false)` 先触发回缩，再取 `ribbon.getAnimations({ subtree: true })`，等色带和后缀的 `finished` 全部 settled，才归还宿主宽度。`revision` 丢弃过时请求，`pending` 串行化 IPC。点击使旧请求失效，随后 `desktop_expand`。Rust 一次 `SetWindowPos` 同时改左边界和尺寸，按当前 DPI 取整。主窗与浮签之间的切换使用 `hide/show`、恢复几何和焦点，200ms 仅属于浮签内的伸缩。[事件与等待](../apps/desktop/src/bookmark.ts#L17) · [原生调整](../apps/desktop/src-tauri/src/desktop.rs#L98) · [还原主窗](../apps/desktop/src-tauri/src/desktop.rs#L202)

**动效偏好。** “关闭流光”和页面隐藏分别通过 `data-motion="off"`、`data-hidden="true"` 将后代及其伪元素设为 `animation: none !important`。这两个选择器保留按钮和浮签的 CSS transition。系统 `prefers-reduced-motion: reduce` 同时将 `animation`、`transition` 设为 `none !important`。原生窗口依然按输入切换到目标尺寸。主题更换直接更新配色，符合条件的按钮背景仍可走 120ms 过渡。[偏好与页面事件](../packages/ui/src/shell.ts#L30) · [媒体查询](../packages/ui/src/style.css#L51)

### 即时反馈与状态更新

| 场景 | 触发、反馈与时间 |
| --- | --- |
| 焦点、按下、禁用 | `:focus-visible` 为 2px 实线强调色轮廓。扩展按钮偏移 4px，输入/文本域/选择框 2px。桌面按钮也为 2px。创建或解锁聚焦主密码，编辑聚焦名称。禁用按钮立即降为 `opacity: .5`，共享光标 `wait`、桌面 `default`。这些属性没有插值。[焦点与禁用](../packages/ui/src/style.css#L65) · [桌面覆盖](../apps/desktop/src/desktop.css#L29) · [门页](../packages/ui/src/app.ts#L112) · [编辑](../packages/ui/src/app.ts#L233) |
| 加载、成功、错误与空态 | 桌面初始文案“正在读取密码库…”。创建、解锁提交后禁用并统一显示“正在解锁…”。编辑保存、恢复、改密、预览和确认导入也会禁用相关按钮。`tell` 更新主区 `role="status"`，对话框同时追加或更新 `role="alert"`。空库与无结果直接替换为标题和提示，读取失败给“重试”。这些路径没有 spinner、骨架或自动淡出的 toast。[外壳状态](../packages/ui/src/shell.ts#L15) · [提示与读取](../packages/ui/src/app.ts#L54) · [导入提交](../packages/ui/src/app.ts#L295) |
| 搜索、选中与增删重排 | 输入停下 **140ms** 才请求列表，此值是防抖等待。`renderRows` 清空列表及详情，保留仍存在的选中 ID，否则取首条，每批添加 100 个按钮。点击即更新 `aria-current` 并异步拉取详情。匹配优先，其次标题、登录名、ID。新增、保存、删除后刷新。没有列表项进退场、位置插值或 FLIP。[列表重建](../packages/ui/src/app.ts#L147) · [详情防过期检查](../packages/ui/src/app.ts#L168) · [排序](../packages/vault/src/vault.ts#L157) |
| 显示/复制、网站操作与徽标 | 详情的密码输入直接在 `password` / `text` 间切换，按钮同步改“显示密码/隐藏密码”。编辑、确认保存、冲突比较中的显示按钮只切换输入类型。复制成功后顶部提示，站点填写后提示用户检查并提交。录入候选列表直接重建，浏览器图标数字通过 `setBadgeText` 更新或清空。2 分钟候选期限没有逐秒计数动画。[详情与填写](../packages/ui/src/app.ts#L176) · [候选及编辑](../packages/ui/src/app.ts#L203) · [冲突比较](../packages/ui/src/app.ts#L311) · [徽标与期限](../apps/extension/src/capture.ts#L55) |
| 弹层与主区切换 | 所有业务对话框共用 `showDialog`，先关闭旧框，再 `showModal()`。取消 / Esc 运行清理，`close()` 后立即 `remove()`。`::backdrop` 是固定 65% 遮罩。设置 → 修改主密码、导入 → 确认导入都直接替换。门页、列表、详情没有页面过渡。锁定、收起及离开页面有显式清理路径，清除敏感内容不等待视觉效果。[对话框与清理](../packages/ui/src/app.ts#L58) · [生命周期](../packages/ui/src/app.ts#L75) · [遮罩](../packages/ui/src/style.css#L94) |

### 性能观察与验证边界

- **浮签可能产生局部布局开销。** 色带逐帧改 `width`、后缀改 `max-width`，都涉及几何尺寸。`opacity` 同步变化。作用域只有小色带和文字，原生尺寸只在请求的目标状态变化时调整。仓库既有 WebView2 回归的记录中，移入后 12.8ms 首次采到变宽，185.9ms 时色带约 49.89 CSS px、视口约 50px，右缘保持不动。该轨迹验证过渡存在。没有跨 DPI 的帧预算或掉帧率数据。[原生实现](../apps/desktop/src-tauri/src/desktop.rs#L103) · [采样脚本](../scripts/test-bookmark.mjs#L80) · [仓库验证摘要](validation/TASK-010.md#L5)
- **列表与导入更可能在数据量大时阻塞输入。** 搜索每次过滤、映射、排序全部账号，再重建首批最多 100 行与详情。切换选中行遍历当前已渲染的行。导入预览一次构建所有冲突的双栏表单，且每条冲突内又执行 `conflicts.filter(...)` 统计同组数，该部分随冲突数呈平方级增长。账号上限 10,000 条，这些是可定位的放大因素，耗时仍需按账号数、冲突数分别测量。[账号查询](../packages/vault/src/vault.ts#L157) · [行更新](../packages/ui/src/app.ts#L148) · [冲突循环](../packages/ui/src/app.ts#L311) · [大小约束](../packages/core/src/model.ts#L7)
- **玻璃的开销集中在扩展。** 大面积 `backdrop-filter`、阴影和静态背景渐变可能增加滚动或内容更新时的绘制/合成工作。持续效果实际只改顶部 1px 线的透明度。桌面内容面板已经明确将 `backdrop-filter` 设为 `none`。本轮没有记录 GPU 时间或滚动掉帧。[扩展材质](../packages/ui/src/style.css#L33) · [桌面覆盖](../apps/desktop/src/desktop.css#L49)

**本轮局部验证。** 用仓库 Vite 在内存中构建真实 `mountVault`，在隔离的无头 Chrome 中注入虚构的 `VaultApi`，加载实际生产 CSS。六组组合为扩展 CSS 视口宽 390、1000px，桌面 CSS 视口宽 1000、800、680、380px。桌面侧栏实得 176px、144px，后两者为顶栏且列表最高 160px。扩展两种宽度下，已选与普通账号行在静止时均为透明底、无内描边。桌面选中行有 `rgb(41, 62, 71)` 底色与 1px 内描边。关闭流光后按钮仍为 `0.12s`。单独模拟系统减少动态效果时，`data-motion` 仍为 `on`，流光为 `none`，按钮过渡为 `0s`。

另测扩展 390 × 520 CSS px，8 个匹配账号、无待确认项、本站记录关闭。列表自 `y≈351` 起、高 240px，详情从 `y≈615` 开始，首个“填写到当前网站”按钮从 `y≈651` 开始。该结果描述指定视口和样本。实际工具栏弹窗高度受浏览器宿主约束。本轮未启动真实密码库、开展新的 WebView2 帧率测试或跨屏 DPI 测试。[挂载与数据接口](../packages/ui/src/app.ts#L25) · [弹窗布局规则](../packages/ui/src/style.css#L101)

## 5. 核心组件与样式/动画源码摘录

选取 3 个组件源文件和正式入口加载的全部 3 份 CSS。每个代码块均按所列行区间逐字提取。折叠项可展开，直接转交 Markdown 原文件也保留全部源码。

<details>
<summary>共享外壳、宿主分支与外观开关</summary>

来源 [packages/ui/src/shell.ts L1–46](../packages/ui/src/shell.ts#L1)

```ts
import type { RuntimeStatus } from '@keyroam/core';

export function mountShell(root: HTMLElement, status: RuntimeStatus) {
  document.documentElement.dataset.platform = status.platform;
  const desktop = status.platform === 'desktop';
  root.classList.toggle('desktop-app', desktop);
  root.innerHTML = desktop ? `
    <aside class="desktop-sidebar" aria-label="主导航">
      <div class="desktop-brand"><span class="brand-mark" aria-hidden="true">K</span><span>KeyRoam</span></div>
      <nav class="desktop-nav" aria-label="密码库操作">
        <button class="nav-vault" type="button" aria-current="page">密码库</button>
        <button class="nav-settings" type="button" hidden>设置</button>
      </nav>
      <div class="sidebar-bottom">
        <p class="vault-state" role="status">正在读取密码库…</p>
        <button class="nav-lock" type="button" hidden>锁定</button>
        <div class="controls"><button class="theme" type="button">切换到浅色</button><button class="motion" type="button" aria-pressed="true">关闭流光</button></div>
        <p class="sidebar-note">本机密码库</p>
      </div>
    </aside>
    <div class="desktop-content"><main></main></div>` : `
    <div class="ambient" aria-hidden="true"></div>
    <header><span class="brand">KeyRoam<span class="brand-dot">.</span></span><div class="controls"><button class="motion" type="button" aria-pressed="true">关闭流光</button><button class="theme" type="button">切换到浅色</button></div></header>
    <main><h1>开发预览</h1>
    <p class="intro">本地密码库 · 加密文件互通</p>
    <section class="glass" aria-labelledby="state-title"><h2 id="state-title">运行环境已连接</h2>
    <p class="runtime" role="status"></p><p>密码库功能正在开发，请勿输入真实账号或密码。</p></section></main>`;
  const runtime = root.querySelector('.runtime');
  if (runtime) runtime.textContent = `浏览器扩展 · ${status.version}`;
  const theme = root.querySelector<HTMLButtonElement>('.theme')!;
  theme.onclick = () => {
    const light = document.documentElement.dataset.theme !== 'light';
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    theme.textContent = light ? '切换到深色' : '切换到浅色';
  };
  const motion = root.querySelector<HTMLButtonElement>('.motion')!;
  motion.onclick = () => {
    const off = document.documentElement.dataset.motion !== 'off';
    document.documentElement.dataset.motion = off ? 'off' : 'on';
    motion.textContent = off ? '开启流光' : '关闭流光';
    motion.setAttribute('aria-pressed', String(!off));
  };
  document.addEventListener('visibilitychange', () => {
    document.documentElement.dataset.hidden = String(document.hidden);
  });
}
```

</details>

<details>
<summary>共享密码库 · 通知、打开与关闭对话框</summary>

来源 [packages/ui/src/app.ts L54–63](../packages/ui/src/app.ts#L54)

```ts
  const tell = (message: string) => {
    notice.textContent = message;
    if (dialog) { let alert = dialog.querySelector<HTMLElement>('.dialog-notice'); if (!alert) { alert = node('p', '', 'dialog-notice'); alert.setAttribute('role', 'alert'); dialog.append(alert); } alert.textContent = message; }
  };
  const closeDialog = () => { dialogCleanup?.(); dialogCleanup = undefined; dialog?.close(); dialog?.remove(); dialog = undefined; };
  const showDialog = (title: string) => {
    closeDialog(); const d = node('dialog'); d.setAttribute('aria-label', title); const heading = node('h2', title);
    const body = node('div', '', 'dialog-body'); d.append(heading, body); root.append(d); dialog = d;
    d.addEventListener('cancel', e => { e.preventDefault(); closeDialog(); }); d.showModal(); return { d, body };
  };
```

</details>

<details>
<summary>共享密码库 · 列表、分批渲染、详情与复制</summary>

来源 [packages/ui/src/app.ts L124–189](../packages/ui/src/app.ts#L124)

```ts
  async function showList(token: number) {
    currentOrigin = undefined;
    if (platform === 'extension') { try { currentOrigin = (await api.call<{ origin: string }>('site.context')).origin; } catch { /* Internal pages retain manual management. */ } }
    const rows = await api.call<Row[]>('list', { query, ...(currentOrigin ? { origin: currentOrigin } : {}) }); if (token !== epoch) return;
    stage.classList.remove('gate'); stage.replaceChildren();
    const toolbar = node('div', '', 'toolbar'); toolbar.append(node('h1', '密码库'));
    const actions = node('div', '', 'actions'); actions.append(button('新增账号', () => edit(), 'primary'), ...(popup ? [button('管理页', () => void api.call('openManagement'))] : [button('导入', () => importFile()), button('导出', () => void guarded(exportFile))]), ...(platform === 'desktop' ? [] : [button('设置', () => settings()), button('锁定', lockVault)]));
    toolbar.append(actions); stage.append(toolbar);
    if (currentOrigin) stage.append(node('p', `当前网站 ${currentOrigin}`, 'site-line'));
    if (platform === 'extension') {
      const recordBar = node('div', '', 'actions recording'); stage.append(recordBar);
      if (currentOrigin) {
        const origin = currentOrigin; const recording = await api.call<{ enabled: boolean }>('record.status', { origin }); if (token !== epoch) return;
        recordBar.append(button(recording.enabled ? '关闭本站记录' : '开启本站记录', () => void guarded(async () => { await api.call(recording.enabled ? 'record.disable' : 'record.enable', { origin }); tell(recording.enabled ? '已停止本站记录。' : '已开启：提交后会生成待确认项。'); await refresh(); })));
        if (recording.enabled) recordBar.append(button('保存当前表单', () => void guarded(async () => { const result = await api.call<{ accepted: boolean }>('record.manual'); tell(result?.accepted ? '已加入待确认记录。' : '没有可保存的完整表单，请检查登录名和密码。'); await refreshCandidates(); })));
      }
      const candidates = node('div', '', 'actions candidates'); recordBar.append(candidates); await refreshCandidates();
    }
    const search = input('搜索账号或网站', query, 'search'); search.wrap.classList.add('search');
    const layout = node('div', '', 'vault-layout'), list = node('div', '', 'account-list'), detail = node('div', '', 'account-detail'); list.setAttribute('aria-label', '账号列表');
    if (platform === 'desktop') { const browser = node('div', '', 'account-browser'); browser.append(search.wrap, list); layout.append(browser, detail); }
    else { stage.append(search.wrap); layout.append(list, detail); }
    stage.append(layout);
    search.control.oninput = () => { query = search.control.value; clearTimeout(searchTimer); searchTimer = setTimeout(() => void guarded(async () => { const latest = await api.call<Row[]>('list', { query, ...(currentOrigin ? { origin: currentOrigin } : {}) }); if (token === epoch) renderRows(latest); }), 140); };
    function renderRows(items: Row[]) {
      list.replaceChildren(); detail.replaceChildren();
      if (!items.length) { detail.append(node('h2', query ? '没有匹配的账号' : '还没有账号'), node('p', query ? '试试名称、登录名或网站。' : '新增一个账号，或导入已有的 KeyRoam 加密文件。', 'hint')); return; }
      selected = items.some(item => item.id === selected) ? selected : items[0]!.id;
      let shown = 0;
      const more = button('显示更多', () => appendPage());
      function appendPage() {
        more.remove();
        for (const row of items.slice(shown, shown + 100)) {
          const item = button('', () => { selected = row.id; for (const sibling of list.querySelectorAll('.account-row')) sibling.removeAttribute('aria-current'); item.setAttribute('aria-current', 'true'); void api.call('touch').catch(() => {}); void guarded(() => showDetail(row.id, detail, token)); }); item.className = 'account-row';
          if (row.id === selected) item.setAttribute('aria-current', 'true');
          item.append(node('strong', row.title), node('span', row.username), node('small', row.matched ? '匹配当前网站' : row.sites.map(s => new URL(s.origin).host).join(' · ') || '未关联网站')); list.append(item);
        }
        shown += 100; if (shown < items.length) list.append(more);
      }
      appendPage();
      void guarded(() => showDetail(selected!, detail, token));
    }
    renderRows(rows);
  }
  async function showDetail(id: string, area: HTMLElement, token: number) {
    const entry = await api.call<Entry>('get', { id }); if (token !== epoch || selected !== id) return;
    area.replaceChildren(node('h2', entry.title));
    if (currentOrigin) {
      const site = entry.sites.find(s => s.origin === currentOrigin);
      area.append(site ? button('填写到当前网站', () => void guarded(() => inspect(entry.id)), 'primary') : button('关联当前网站', () => bindSite(entry)));
      if (site?.usernameOverride) area.append(button('复制本站登录名', () => void guarded(() => copy(entry.id, 'username', currentOrigin))));
    }
    const username = input('登录名', entry.username); username.control.readOnly = true; username.wrap.classList.add('credential');
    const password = input('密码', entry.password, 'password'); password.control.readOnly = true; password.wrap.classList.add('credential');
    username.wrap.append(button('复制登录名', () => void guarded(() => copy(id, 'username'))));
    password.wrap.append(button('显示密码', () => { const show = password.control.type === 'password'; password.control.type = show ? 'text' : 'password'; password.wrap.querySelector('button')!.textContent = show ? '隐藏密码' : '显示密码'; }), button('复制密码', () => void guarded(() => copy(id, 'password'))));
    area.append(username.wrap, password.wrap);
    if (entry.sites.length) { area.append(node('h3', '关联网站')); for (const site of entry.sites) area.append(node('p', `${site.origin}${site.usernameOverride ? ` · ${site.usernameOverride}` : ''}`, 'site-line')); }
    if (entry.notes) area.append(node('h3', '备注'), node('p', entry.notes, 'notes'));
    const actions = node('div', '', 'actions'); actions.append(button('编辑', () => edit(entry)), button('删除', () => confirmDelete(entry), 'danger')); area.append(actions);
  }
  async function copy(id: string, field: 'username' | 'password', origin?: string) {
    const token = epoch; const entry = await api.call<Entry>('get', { id }); if (token !== epoch) return;
    const value = field === 'username' && origin ? entry.sites.find(site => site.origin === origin)?.usernameOverride ?? entry.username : entry[field];
    await navigator.clipboard.writeText(value); await api.call('touch'); tell(`已复制${field === 'password' ? '密码' : '登录名'}。`);
  }
```

</details>

<details>
<summary>桌面浮签 · DOM、输入事件、动画结束与原生窗口协调</summary>

来源 [apps/desktop/src/bookmark.ts L1–49](../apps/desktop/src/bookmark.ts#L1)

```ts
import { invoke } from '@tauri-apps/api/core';

export function mountBookmark() {
  const bookmark = document.createElement('button');
  bookmark.className = 'desktop-bookmark';
  bookmark.type = 'button';
  bookmark.setAttribute('aria-label', '展开 KeyRoam');
  const ribbon = document.createElement('span');
  ribbon.className = 'bookmark-ribbon';
  const suffix = document.createElement('span');
  suffix.className = 'bookmark-suffix';
  suffix.textContent = 'ey';
  ribbon.append('K', suffix);
  bookmark.append(ribbon);
  document.body.append(bookmark);

  let revision = 0;
  let pending = Promise.resolve();
  const collapsed = () => document.documentElement.dataset.desktopMode === 'bookmark';
  const peek = (extended: boolean) => {
    const request = ++revision;
    if (!collapsed()) return;
    bookmark.dataset.extended = String(extended);
    // Reserve the drawing area on entry. Release it after the ribbon slides back.
    const transitions = extended ? [] : ribbon.getAnimations({ subtree: true });
    void Promise.allSettled(transitions.map(t => t.finished)).then(() => {
      pending = pending.then(async () => {
        if (request !== revision || !collapsed()) return;
        await invoke('desktop_peek', { extended });
      }).catch(() => {
        if (request === revision) bookmark.dataset.extended = 'false';
      });
    });
  };
  bookmark.addEventListener('pointerenter', () => peek(true));
  bookmark.addEventListener('pointerleave', () => peek(bookmark.matches(':focus-visible')));
  bookmark.addEventListener('focus', () => { if (bookmark.matches(':focus-visible')) peek(true); });
  bookmark.addEventListener('blur', () => peek(bookmark.matches(':hover')));
  window.addEventListener('blur', () => peek(false));
  document.addEventListener('visibilitychange', () => { if (document.hidden) peek(false); });
  bookmark.addEventListener('click', () => {
    revision++;
    void pending.then(() => invoke('desktop_expand')).catch(() => peek(false));
  });
  new MutationObserver(() => {
    revision++;
    bookmark.dataset.extended = 'false';
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-desktop-mode'] });
}
```

</details>

<details>
<summary>全局样式 · 完整主题、交互、流光与扩展布局</summary>

来源 [packages/ui/src/style.css L1–104](../packages/ui/src/style.css#L1)

```css
:root {
  color-scheme: dark;
  --bg: #12191f;
  --text: #eef2f3;
  --muted: #becbd0;
  --accent: #b6ebdf;
  --surface: rgb(32 43 52 / 60%);
  --line: rgb(225 241 244 / 24%);
  --mint: #66cdb7;
  --lilac: #a8a4dd;
  --peach: #ddb59f;
  --shadow: rgb(4 12 23 / 25%);
  font-family: "Segoe UI", "Microsoft YaHei", sans-serif;
  font-synthesis: none;
  background: var(--bg);
  color: var(--text);
  scrollbar-color: var(--line) var(--bg);
}
:root[data-theme="light"] {
  color-scheme: light;
  --bg: #e6e8ee;
  --text: #222d39;
  --muted: #4d5d6b;
  --accent: #236558;
  --surface: rgb(255 255 255 / 48%);
  --line: rgb(255 255 255 / 75%);
  --shadow: rgb(49 58 80 / 12%);
}
* { box-sizing: border-box; }
::selection { background: var(--mint); color: #142c28; }
body { margin: 0; min-width: 340px; overflow-x: hidden; }
#app { max-width: 920px; margin: auto; padding: 30px 36px; isolation: isolate; }
.ambient { position: fixed; z-index: -1; inset: 0; pointer-events: none; background: radial-gradient(ellipse at 17% 68%, color-mix(in srgb, var(--mint) 28%, transparent), transparent 48%), radial-gradient(ellipse at 76% 22%, color-mix(in srgb, var(--lilac) 28%, transparent), transparent 48%), radial-gradient(ellipse at 83% 90%, color-mix(in srgb, var(--peach) 28%, transparent), transparent 43%); }
header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.brand { font-size: 26px; font-weight: 650; letter-spacing: -.03em; }
.brand-dot { color: var(--accent); }
.controls { display: flex; gap: 8px; }
button { font: inherit; font-size: 12px; color: var(--text); background: var(--surface); border: 1px solid var(--line); border-radius: 18px; padding: 10px 15px; cursor: pointer; transition: background-color 120ms ease; }
button:hover { background: color-mix(in srgb, var(--surface), var(--mint) 12%); }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
main { padding: 48px 0 32px; max-width: 680px; }
h1 { font-size: 26px; font-weight: 600; line-height: 1.35; letter-spacing: -.03em; margin: 0 0 10px; text-wrap: balance; }
p { line-height: 1.85; text-wrap: pretty; }
.intro { color: var(--muted); font-size: 14px; }
.glass { position: relative; isolation: isolate; overflow: hidden; background: var(--surface); backdrop-filter: blur(12px) saturate(120%); border: 1px solid var(--line); border-radius: 24px; padding: 28px; margin: 40px 0 20px; box-shadow: 0 14px 36px var(--shadow), inset 0 1px 0 rgb(255 255 255 / 18%); }
.glass::before { content: ""; position: absolute; pointer-events: none; top: 0; left: 24px; right: 24px; height: 1px; background: linear-gradient(90deg, transparent, var(--mint), var(--lilac), var(--peach), transparent); animation: gleam 7s ease-in-out infinite alternate; }
h2 { font-size: 18px; font-weight: 600; margin: 0 0 12px; }
.runtime { color: var(--accent); }
section p { font-size: 14px; color: var(--muted); }
section p:last-child { margin-bottom: 0; }
@keyframes gleam { from { opacity: .4; } to { opacity: 1; } }
:root[data-motion="off"] *, :root[data-motion="off"] *::before, :root[data-motion="off"] *::after,
:root[data-hidden="true"] *, :root[data-hidden="true"] *::before, :root[data-hidden="true"] *::after { animation: none !important; }
@media(prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
@supports not (backdrop-filter: blur(1px)) { .glass { background: var(--bg); } }
@media(max-width: 500px) { #app { padding: 20px; } main { padding: 32px 0 24px; } .glass { padding: 22px; margin-top: 24px; } .controls { gap: 6px; } button { padding: 9px 11px; } .brand { font-size: 18px; } }

.vault-main { max-width: none; padding: 12px 0; }
.notice { min-height: 24px; font-size: 14px; color: var(--accent); margin: 12px 0 0; }
.vault-surface { margin-top: 12px; min-height: 500px; padding: 28px; }
.gate { max-width: 440px; min-height: 0; margin: 36px auto; }
.gate h1 { margin-bottom: 26px; }
.field { display: flex; flex-wrap: wrap; gap: 8px; font-size: 14px; margin: 18px 0; }
.field > span, .field > small { flex-basis: 100%; color: var(--muted); }
input, textarea, select { font: inherit; font-size: 14px; color: var(--text); background: color-mix(in srgb, var(--bg) 70%, transparent); border: 1px solid var(--line); border-radius: 8px; padding: 11px 12px; min-width: 0; width: 100%; }
input:focus-visible, textarea:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
textarea { resize: vertical; }
input[type="file"] { padding: 8px; }
button { border-radius: 8px; }
button:disabled { opacity: .5; cursor: wait; }
button.primary { color: var(--bg); background: var(--accent); border-color: transparent; }
.danger { color: #f0a8a1; }
:root[data-theme="light"] .danger { color: #9b332c; }
.hint, small { color: var(--muted); font-size: 12px; line-height: 1.65; }
.desktop-check { display: flex; align-items: center; gap: 8px; font-size: 14px; }
.desktop-check input { width: 16px; height: 16px; }
.settings-footer { margin-top: 20px; }
.toolbar, .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.toolbar { justify-content: space-between; gap: 18px; }
.toolbar h1 { margin: 0; font-size: 18px; }
.vault-layout { display: grid; grid-template-columns: minmax(180px, 1fr) minmax(0, 1.6fr); gap: 28px; margin-top: 28px; }
.account-list { display: flex; flex-direction: column; gap: 2px; max-height: 600px; overflow-y: auto; }
.account-row { display: flex; flex-direction: column; align-items: flex-start; text-align: left; gap: 5px; border: 0; background: transparent; border-radius: 8px; padding: 13px 10px; }
.account-row strong { font-size: 14px; font-weight: 600; }
.account-row span, .account-row small { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.account-detail { min-width: 0; }
.credential input { flex: 1; width: 0; min-width: 120px; }
.credential button { padding: 8px 10px; }
.account-detail .field { margin: 14px 0; }
.account-detail h2 { overflow-wrap: anywhere; }
h3 { font-size: 14px; font-weight: 600; margin: 24px 0 8px; }
.site-line { overflow-wrap: anywhere; margin: 6px 0; font-size: 12px; }
.notes { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; }
dialog { color: var(--text); background: var(--bg); border: 1px solid var(--line); border-radius: 18px; padding: 28px; width: min(640px, calc(100vw - 32px)); max-height: calc(100vh - 40px); box-shadow: 0 18px 60px var(--shadow); }
dialog::backdrop { background: rgb(5 12 19 / 65%); }
dialog button + button, form > button + button { margin-left: 8px; }
.comparison { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
.comparison > div { min-width: 0; }
.comparison p { margin: 6px 0; font-size: 14px; overflow-wrap: anywhere; }
.conflict { border-bottom: 1px solid var(--line); padding-bottom: 18px; margin-bottom: 22px; }
.popup { width: 390px; min-height: 520px; }
.popup #app { padding: 16px; }
.popup .vault-surface { padding: 16px; }
@media(max-width: 600px) { .vault-surface { padding: 20px; } .vault-layout { grid-template-columns: 1fr; gap: 24px; } .account-list { max-height: 240px; } .comparison { grid-template-columns: 1fr; } .toolbar .actions { gap: 6px; } dialog { padding: 22px; } .credential input { flex-basis: 100%; } }
```

</details>

<details>
<summary>桌面覆盖 · 完整主题、侧栏、列表、对话框与两个断点</summary>

来源 [apps/desktop/src/desktop.css L1–116](../apps/desktop/src/desktop.css#L1)

```css
:root[data-platform="desktop"] {
  --bg: #11171d;
  --text: #eef2f3;
  --muted: #a8b7c5;
  --accent: #b6ebdf;
  --surface: #1c2731;
  --line: #3c4d59;
  --field: #18212a;
  --divider: #2d3b46;
  --selected: #293e47;
  font-family: "Segoe UI", "Microsoft YaHei UI", sans-serif;
  font-size: 14px;
}
:root[data-platform="desktop"][data-theme="light"] {
  --bg: #f5f7f9;
  --text: #202d39;
  --muted: #536575;
  --accent: #236558;
  --surface: #e9eff2;
  --line: #a4b4bf;
  --field: #fff;
  --divider: #cfdae1;
  --selected: #d4e8e2;
}
:root[data-platform="desktop"] body { min-width: 0; height: 100vh; overflow: hidden; }
#app.desktop-app { display: grid; grid-template-columns: 176px minmax(0, 1fr); max-width: none; height: 100vh; padding: 0; margin: 0; }
.desktop-app [hidden] { display: none !important; }
.desktop-app p { line-height: 1.6; }
.desktop-app button { min-height: 32px; padding: 6px 12px; border-radius: 6px; font-size: 14px; }
.desktop-app button:disabled { cursor: default; }
.desktop-app button:focus-visible { outline-offset: 2px; }
.desktop-app input, .desktop-app select, .desktop-app textarea { padding: 8px 10px; background: var(--field); border-radius: 6px; caret-color: var(--accent); }
.desktop-app input, .desktop-app select { min-height: 36px; }
.desktop-app h1 { font-size: 22px; line-height: 1.35; letter-spacing: 0; }
.desktop-app h2 { font-size: 18px; }
.desktop-sidebar { min-height: 0; display: flex; flex-direction: column; padding: 24px 14px 16px; border-right: 1px solid var(--divider); background: linear-gradient(165deg, color-mix(in srgb, var(--mint) 5%, var(--surface)), var(--surface) 65%); overflow-y: auto; }
.desktop-brand { display: flex; gap: 10px; align-items: center; padding: 0 6px; font-size: 18px; font-weight: 600; }
.brand-mark { display: grid; place-items: center; width: 26px; height: 28px; border: 1px solid var(--line); border-radius: 5px; font-size: 14px; color: var(--accent); }
.desktop-nav { display: grid; gap: 5px; margin-top: 32px; }
.desktop-nav button { text-align: left; min-height: 36px; border-color: transparent; background: transparent; }
.desktop-nav button:hover, .sidebar-bottom button:hover { background: var(--selected); }
.desktop-nav button[aria-current="page"] { background: var(--selected); font-weight: 600; }
.sidebar-bottom { margin-top: auto; padding-top: 24px; }
.sidebar-bottom .controls { display: grid; gap: 6px; margin-top: 16px; }
.sidebar-bottom button { width: 100%; text-align: left; background: transparent; font-size: 12px; }
.sidebar-bottom .motion { border-color: transparent; color: var(--muted); }
.sidebar-note, .vault-state { color: var(--muted); font-size: 12px; margin: 0 6px 12px; }
.sidebar-note { margin: 12px 6px 0; }
.desktop-content { position: relative; min-width: 0; min-height: 0; overflow: hidden; }
.desktop-content::before { content: ""; position: absolute; top: 0; left: 0; right: 0; height: 1px; background: linear-gradient(90deg, var(--mint), var(--lilac), transparent); animation: gleam 7s ease-in-out infinite alternate; pointer-events: none; }
.desktop-app .vault-main { display: flex; flex-direction: column; max-width: none; height: 100%; padding: 24px; overflow: auto; }
.desktop-app .notice { flex: 0 0 auto; margin: 0 0 12px; min-height: 0; font-size: 12px; }
.desktop-app .notice:empty { display: none; }
.desktop-app .vault-surface { flex: 1; min-width: 0; min-height: 0; margin: 0; padding: 0; border: 0; border-radius: 0; background: transparent; box-shadow: none; backdrop-filter: none; overflow: visible; }
.desktop-app .vault-surface::before { display: none; }
.desktop-app .gate { flex: 0 0 auto; width: 100%; max-width: 360px; margin: 40px auto 24px; }
.desktop-app .gate h1 { margin-bottom: 10px; }
.desktop-app .gate-summary { margin: 0 0 28px; font-size: 14px; }
.desktop-app .gate .field { margin: 16px 0; gap: 6px; }
.desktop-app .gate .hint { margin: 14px 0 20px; }
.desktop-app .gate .primary { min-width: 112px; }
.desktop-app .gate .recovery-action { display: block; margin-top: 24px; padding: 0; border: 0; background: transparent; color: var(--muted); font-size: 12px; text-decoration: underline; text-underline-offset: 3px; }
.desktop-app .vault-surface:not(.gate) { display: flex; flex-direction: column; }
.desktop-app .toolbar { flex: 0 0 auto; gap: 12px; padding-bottom: 20px; }
.desktop-app .toolbar h1 { font-size: 22px; }
.desktop-app .toolbar .actions { gap: 6px; }
.desktop-app .vault-layout { flex: 1; min-height: 0; grid-template-columns: minmax(180px, .85fr) minmax(0, 1.35fr); gap: 0; margin: 0; border-top: 1px solid var(--divider); }
.desktop-app .account-browser { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 18px 16px 0 0; border-right: 1px solid var(--divider); }
.desktop-app .search { flex: 0 0 auto; margin: 0 0 10px; gap: 6px; }
.desktop-app .search > span { font-size: 12px; }
.desktop-app .account-list { flex: 1; max-height: none; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.desktop-app .account-row { flex: 0 0 auto; gap: 3px; min-height: 64px; padding: 10px; border-radius: 6px; }
.desktop-app .account-row strong { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.desktop-app .account-row span, .desktop-app .account-row small { white-space: nowrap; font-size: 12px; color: var(--muted); }
.desktop-app .account-row[aria-current="true"] { background: var(--selected); box-shadow: inset 0 0 0 1px var(--line); }
.desktop-app .account-detail { min-height: 0; padding: 24px 0 20px 24px; overflow-y: auto; overscroll-behavior: contain; }
.desktop-app .account-detail h2 { margin-bottom: 24px; }
.desktop-app .account-detail .notes { line-height: 1.6; }
.desktop-app .account-detail .field { margin: 16px 0; }
.desktop-app .credential { gap: 6px; }
.desktop-app .credential > span { font-size: 12px; }
.desktop-app .credential button { font-size: 12px; padding: 6px 8px; }
.desktop-app .account-detail .actions { margin-top: 24px; }
.desktop-app dialog { width: min(560px, calc(100vw - 32px)); padding: 24px; border-radius: 10px; }
.desktop-app dialog h2 { padding-bottom: 16px; margin-bottom: 0; border-bottom: 1px solid var(--divider); }
.desktop-app dialog .field { margin: 16px 0; gap: 6px; }
.desktop-app .settings-section { padding: 20px 0; border-bottom: 1px solid var(--divider); }
.desktop-app .settings-section h3 { margin: 0 0 14px; }
.desktop-app .settings-section .field:first-of-type { margin-top: 0; }
.desktop-app .settings-section button + button { margin-left: 8px; }
.desktop-app .settings-footer { display: flex; justify-content: flex-end; }
@media (max-width: 800px) {
  #app.desktop-app { grid-template-columns: 144px minmax(0, 1fr); }
  .desktop-app .vault-main { padding: 20px; }
  .desktop-app .toolbar { align-items: flex-start; flex-direction: column; }
  .desktop-app .vault-layout { grid-template-columns: minmax(160px, .9fr) minmax(0, 1.1fr); }
  .desktop-app .account-detail { padding-left: 16px; }
  .desktop-app .credential input { width: 100%; flex-basis: 100%; }
}
@media (max-width: 680px) {
  #app.desktop-app { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
  .desktop-sidebar { display: grid; grid-template-columns: auto 1fr; gap: 12px 18px; padding: 12px 16px; border-right: 0; border-bottom: 1px solid var(--divider); overflow: visible; }
  .desktop-brand { padding: 0; }
  .desktop-nav { display: flex; justify-content: flex-end; gap: 4px; margin: 0; }
  .sidebar-bottom { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; grid-column: 1 / -1; gap: 8px; padding: 0; }
  .sidebar-bottom .controls { display: flex; gap: 8px; margin: 0; }
  .sidebar-bottom button { width: auto; }
  .sidebar-bottom .vault-state { margin: 0 auto 0 0; }
  .sidebar-note { display: none; }
  .desktop-app .vault-main { padding: 20px; }
  .desktop-app .gate { margin-top: 20px; }
  .desktop-app .vault-layout { display: flex; flex-direction: column; flex: 0 0 auto; }
  .desktop-app .account-browser { flex: 0 0 auto; border-right: 0; padding: 16px 0; }
  .desktop-app .account-list { flex: 0 0 auto; max-height: 160px; }
  .desktop-app .account-detail { flex: 0 0 auto; overflow: visible; border-top: 1px solid var(--divider); padding: 20px 0; }
}
```

</details>

<details>
<summary>浮签样式 · 完整裁切、文字及过渡配置</summary>

来源 [apps/desktop/src/bookmark.css L1–25](../apps/desktop/src/bookmark.css#L1)

```css
.desktop-bookmark { display: none; }
:root[data-desktop-mode="bookmark"] { background: transparent; color-scheme: dark; }
:root[data-desktop-mode="bookmark"] body { min-width: 0; overflow: hidden; background: transparent; }
:root[data-desktop-mode="bookmark"] #app { display: none; }
:root[data-desktop-mode="bookmark"] .desktop-bookmark {
  display: block; position: fixed; inset: 0; width: 100%; height: 100%;
  border: 0; padding: 0; background: transparent;
}
.bookmark-ribbon {
  --slide: 200ms cubic-bezier(.22, .68, .2, 1);
  /* The fixed-height host uses 36:72 and 64:72 bounds, including at WebView zoom. */
  position: absolute; inset: 0 0 0 auto; width: 50vh; padding-bottom: 10px;
  display: flex; align-items: center; justify-content: center; border-radius: 6px 0 0 0;
  /* Expose only the left half; the opposite tail continues beyond the screen edge. */
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - 9px), 0 100%);
  background: linear-gradient(165deg, #b6ebdf, #aaa7d2 60%, #e0c1ab); color: #182d30;
  font-size: 18px; font-weight: 650; opacity: .38;
  transition: width var(--slide), opacity var(--slide); white-space: nowrap;
}
.bookmark-suffix {
  max-width: 0; overflow: hidden; opacity: 0;
  transition: max-width var(--slide), opacity var(--slide);
}
.desktop-bookmark[data-extended="true"] .bookmark-ribbon { width: calc(100vh * 64 / 72); opacity: .92; }
.desktop-bookmark[data-extended="true"] .bookmark-suffix { max-width: 2ch; opacity: 1; }
```

</details>

## 6. 基于代码的客观短板总结

| 维度 | 代码证据及对使用者的影响 | 可优化点 |
| --- | --- | --- |
| 视觉层次 · 当前操作对象 | 两端都写入 `aria-current="true"`，只有桌面定义持久选中底色和描边。扩展一旦移开鼠标，两个账号行的样式无法表明右侧或下方详情属于谁。“匹配当前网站”描述的是站点关系，同一站点可以同时有多个匹配账号。[行生成](../packages/ui/src/app.ts#L151) · [桌面选中态](../apps/desktop/src/desktop.css#L72) | 为扩展增加能与 Hover、键盘焦点及多项站点匹配同时区分的选中标记。 |
| 信息密度 · 填写入口 | 390px 弹窗依次排工具栏、网站与记录、搜索、最高 240px 的列表，最后才是详情和填写。第 4 节样本中，界面已自动选中首个匹配账号，仍需滚动才能填写。[列表构造顺序](../packages/ui/src/app.ts#L124) · [窄屏规则](../packages/ui/src/style.css#L101) | 在匹配行或列表前提供与当前选中账号明确关联的填写入口，保留现有字段组确认。 |
| 信息密度 · 冲突比较 | 核心已生成 `changedFields`。预览绘制本地/导入的所有标题、登录名、默认掩码密码、备注和网站，却未用该字段高亮差异。≤600px 双栏再变上下两段，仅改一项也需逐字段比对。[差异计算](../packages/core/src/merge.ts#L37) · [预览渲染](../packages/ui/src/app.ts#L305) · [窄屏规则](../packages/ui/src/style.css#L104) | 在字段名旁标明已变更项，密码差异可在保持掩码时标注，两份完整记录仍可查看。 |
| 交互反馈 · 控件状态 | 深色主按钮 Hover 前后同色，缺少自定义按下态。创建库时按钮也显示“正在解锁…”。详情会同步更新密码显隐按钮文案，编辑、保存候选及冲突框维持原文案，所显示的动作可能与当前状态相反。[按钮规则](../packages/ui/src/style.css#L38) · [门页提交](../packages/ui/src/app.ts#L112) · [详情显隐](../packages/ui/src/app.ts#L176) · [编辑显隐](../packages/ui/src/app.ts#L222) | 优先使操作名称、忙碌态和显隐状态一致，再给主要按钮可辨认的 Hover / 按下反馈。 |
| 动效连贯性 · 用户主动切换 | 浮签支持渐变和中途反向。设置 → 改密及导入 → 冲突预览在同一位置立即移除旧框、建立新框。列表刷新还会清空详情再等待取数，用户缺少从上一步定位到下一步的视觉线索。[弹层生命周期](../packages/ui/src/app.ts#L58) · [详情重建](../packages/ui/src/app.ts#L148) · [导入两步](../packages/ui/src/app.ts#L295) | 优先保留弹层上下文、标题与键盘焦点，必要时为用户主动切换引入短过渡。锁定、收起、离页继续即时清除明文，并尊重系统减少动态效果。 |
