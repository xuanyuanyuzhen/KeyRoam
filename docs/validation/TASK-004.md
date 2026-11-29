# TASK-004 共享密码库核心

- 日期：2026-11-29；本机Windows11、Chrome158、Edge/WebView2 158；全部虚构数据、工作区隔离目录。
- 当前：核心、正式存储和双浏览器后台生命周期均已通过。管理界面/恢复交互由TASK-005验证，不把直接API调用算完整用户流程。

## 已执行

1. `pnpm check`：类型/lint、51项契约/合并/权限边界测试、扩展构建通过。
2. `powershell -NoProfile -File scripts/desktop.ps1 test`：正式Rust Store真实文件3项通过（CAS/备份轮换、占用/排他锁、损坏/缺失当前文件）。原型12项中断证据仍在TASK-002，不能替代本项正式测试。
3. `pnpm build:risk:desktop`、`pnpm test:risk --quick`：三宿主生产KdfRunner、Vault与实际IndexedDbStore/DesktopStore通过；证据`output/risk/results-quick.json`中的productVault/productStore。覆盖建库、取消与晚到、CRUD与无密码列表、旧版本拒绝、提交前锁定、错误密码保留原库、认证会话恢复、独立源文件导入、重复导入、旧预览失效、导出与改密、双时钟过期。桌面原生退出0、控制台0问题。
4. `node scripts/test-coordinator.mjs`：正式扩展后台多UI租约/关闭释放、真实CAS、子frame拒绝、自然休眠/认证恢复、锁定拒绝读取、重启锁定。完整结果以`output/core/coordinator.json`为准。

## 实现与边界

- packages/vault负责会话/版本与临时导入计划；按需解密，不常驻整库明文。packages/crypto临时Worker只做固定64MiB/3派生，结束/取消terminate。
- 扩展后台可信主frame路径与租约所有者校验，storage.session限制TRUSTED_CONTEXTS；临时文件传递只保存密文到IDB并使用短期ID，不将32MiB文件编码成runtime JSON数字数组。
- 桌面程序旁keyroam-data固定目录，Rust二进制IPC、固定窗口/URL检查、进程锁。测试复制exe到.test-data目录，不接触个人库。
- 未覆盖：UI闭环、实际完整15分钟等待/系统睡眠、用户资源目标及最终规模测量。当前原型壳还包含诊断模块，内存采样不能作为成品阈值。
