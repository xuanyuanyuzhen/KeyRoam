# TASK-010 桌面浮签、托盘与自启

## 轻量预览版（2026-12-13）

对照 `b40fb61`，轻量化未改动浮签样式、交互及原生窗口代码。[隔离桌面实测](UI-LITE-V1.md)通过置顶、移入移出、重复收放、闲置锁定和恢复主窗口检查。托盘菜单、截图工具和系统登录仍待人工体验。

## R-027 即时伸缩（2026-12-02）

真实 WebView2 最终候选通过。逐帧记录首个可见宽度变化约 13ms，约 186ms 接近全宽，右侧固定、收回途中移回可反向伸出。缩放下收起与伸出两端均完整可见。四次关闭与点击恢复、置顶、65 秒锁定及冷启动通过。截图和逐帧结果见 output/bookmark-instant-final。

## R-026 新桌面布局兼容回归（2026-12-01）

`KEYROAM_BOOKMARK_OUTPUT=output/bookmark-desktop-ui node scripts/test-bookmark.mjs` PASS，实测b4e79bab657869f4ea49fcd0873aeebd800fc505b98745df24007cd8a98a44e3候选。桌面新增布局样式后，浮签仍正确隐藏主界面；500ms伸出Key、短悬停取消/收回、外部降层遮挡恢复、4轮收起含最大化/最小化、单WebView/清明文DOM、真实65秒锁定、设置持久化、冷启动/退出通过，控制台0。结果及新截图在output/bookmark-desktop-ui；memory.csv不用于资源比较。原生托盘菜单、登录和跨屏/DPI等人工边界未变化。

## 初版证据（2026-11-29）

- 2026-11-29；依据R-019/D-023；Windows 11真实Tauri/WebView2，1000条独立生成假库。
- `node scripts/test-bookmark.mjs` PASS：真实窗口CloseMainWindow后收为侧边书签且进程继续；同一WebView，收起清明文DOM/草稿，透明度由.38升到.92；真实等待65秒（设置1分钟）后展开要求重新解锁；直接退出偏好落盘并重启保持；--bookmark冷启动书签始终锁定，默认自启关闭；控制台0。
- 证据：output/bookmark/results.json、bookmark-idle.png、bookmark-hover.png、settings.png、memory.csv。书签默认置右边、展开调用always-on-top；不同DPI下viewport宽度不是固定CSS38px，原测试固定宽度失败，现检验实际窄小可用范围并审图。底部凹口裁切已修复为随视口高度。
- `scripts/desktop.ps1 test`：6项PASS，包括真实隔离注册表读写及不删除其他安装值。测试使用HKCU/Software/KeyRoam-Test-<pid>，不是Run键，随后删除；没有给本机设置登录自启。
- 正式Run配置仅可信原生代码可读写，固定当前exe路径，开关读取实际注册表；卸载只在精确匹配当前安装命令时移除。真实登录触发未测。
- 新关闭策略下 `node scripts/test-management.mjs` 三端管理回归PASS；已有退出回归显式选择可配置的exit偏好，不将默认收起当退出通过。

未覆盖：原生系统托盘菜单的人工鼠标操作、实际Windows登录、跨显示器/不同DPI移动和长期驻留。computer-use规则禁止代理操作密码管理器，未用其他UI自动化绕过其原生菜单边界。托盘代码/菜单已编译并随真实进程创建，但不把代码存在当菜单点击验收。

实现已完成并通过以上自动验证，任务暂保留IN_PROGRESS，原生托盘交互和用户体验验收后才能关闭。后续用户手动核对：右键托盘“退出 KeyRoam”确实关闭；开启/关闭自启、注销登录后行为正确；书签位置/透明度/置顶是否合适。

## R-021 浮签修复回归（2026-11-29）

- 旧用户窗口只读检查显示Visible=true、未最小化且在屏幕内，但原生WS_EX_TOPMOST丢失。新断言在旧exe上真实FAIL，见output/bookmark-regression-before/failure.json；这支持“可能被遮挡”的原因，未复现用户截图工具完整操作。
- 浮签改为36×72逻辑尺寸，连续悬停500ms向左扩为88×72，K变Key，保留左上6px圆角及底部凹口。移出取消/收回，原生窗口跟随宽度，不留下大块透明区域拦截鼠标。
- 首次只在显示/焦点事件重置置顶的修复仍未通过外部降层反例；最终用Windows WM_WINDOWPOSCHANGED核对并恢复真实TOPMOST，无轮询且不抢焦点。最小化收起前先恢复，避免保存过小尺寸。
- 最终 `node scripts/test-bookmark.mjs` PASS（会话26021，退出0）：36×72至88×72，右边缘2560不变；200ms不提前展开、短悬停取消；外部降低层级并用自建窗口遮挡后仍可见且置顶；4次收起/展开含最大化/最小化且恢复宽度正常；单WebView、清明文DOM、65秒自动锁定、设置/冷启动/退出均通过，控制台0。
- 最终证据：output/bookmark-refinement/results.json、bookmark-idle.png、bookmark-hover.png、settings.png；中途用户退出测试实例另记interrupted-by-user-exit.json。该目录failure.json保留中断诊断，不当成最终结果。memory.csv未按独立资源试验控制，不能用于新旧占用比较。
- `node scripts/test-management.mjs`在最终修复构建再次PASS，覆盖三入口互通、改密、取消及恢复。51项核心测试、6项Rust测试、类型/lint及release构建通过。
- 待人工：用户截图工具触发场景、托盘菜单、真实Windows登录、跨屏/DPI和长期驻留；本轮不把这些写成已验收。TASK-010保留IN_PROGRESS。

## R-024 边缘露出样式（2026-11-29）

用户澄清希望书签仍保持当前样式，但右端藏起，看起来像长书签只露出一截。轮廓改为仅绘制左半段、底部斜边延伸到屏幕右缘，展开宽度由88减为64逻辑像素；收起36×72和500ms交互保持。

`pnpm build:desktop`成功；`KEYROAM_BOOKMARK_OUTPUT=output/bookmark-edge node scripts/test-bookmark.mjs` PASS，控制台0。实际原生边界收起2524～2560、伸出2496～2560，截图确认Key完整、右尾角隐藏；短悬停取消、收回/点击、外部降层恢复、反复收起、尺寸恢复、单WebView、65秒锁定、设置/冷启动均通过。证据output/bookmark-edge/results.json及bookmark-idle/hover.png；不把memory.csv作为新资源验收。人工边界沿用上节。
