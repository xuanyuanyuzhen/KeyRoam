# TASK-010 桌面浮签、托盘与自启

- 2026-11-29；依据R-019/D-023；Windows 11真实Tauri/WebView2，1000条独立生成假库。
- `node scripts/test-bookmark.mjs` PASS：真实窗口CloseMainWindow后收为侧边书签且进程继续；同一WebView，收起清明文DOM/草稿，透明度由.38升到.92；真实等待65秒（设置1分钟）后展开要求重新解锁；直接退出偏好落盘并重启保持；--bookmark冷启动书签始终锁定，默认自启关闭；控制台0。
- 证据：output/bookmark/results.json、bookmark-idle.png、bookmark-hover.png、settings.png、memory.csv。书签默认置右边、展开调用always-on-top；不同DPI下viewport宽度不是固定CSS38px，原测试固定宽度失败，现检验实际窄小可用范围并审图。底部凹口裁切已修复为随视口高度。
- `scripts/desktop.ps1 test`：6项PASS，包括真实隔离注册表读写及不删除其他安装值。测试使用HKCU/Software/KeyRoam-Test-<pid>，不是Run键，随后删除；没有给本机设置登录自启。
- 正式Run配置仅可信原生代码可读写，固定当前exe路径，开关读取实际注册表；卸载只在精确匹配当前安装命令时移除。真实登录触发未测。
- 新关闭策略下 `node scripts/test-management.mjs` 三端管理回归PASS；已有退出回归显式选择可配置的exit偏好，不将默认收起当退出通过。

未覆盖：原生系统托盘菜单的人工鼠标操作、实际Windows登录、跨显示器/不同DPI移动和长期驻留。computer-use规则禁止代理操作密码管理器，未用其他UI自动化绕过其原生菜单边界。托盘代码/菜单已编译并随真实进程创建，但不把代码存在当菜单点击验收。

实现已完成并通过以上自动验证，任务暂保留IN_PROGRESS，原生托盘交互和用户体验验收后才能关闭。后续用户手动核对：右键托盘“退出 KeyRoam”确实关闭；开启/关闭自启、注销登录后行为正确；书签位置/透明度/置顶是否合适。
