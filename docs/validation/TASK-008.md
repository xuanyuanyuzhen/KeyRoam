# TASK-008 集成、恢复与安全边界

- 日期：2026-11-29；Windows 11 / Chrome 158.0.8127.37 / Edge与WebView2 158.0.4370.45；只用工作区隔离实例和虚构凭据。
- 对应 T-001～009、T-012 / AC-001～006、AC-008。以下为已执行证据，用户体验验收仍归 TASK-009。

| 检查 | 实际结果与证据 |
| --- | --- |
| 类型、lint、严格容器/模型/合并/来源规则 | `pnpm check` PASS，51项测试、0失败；独立libargon2/OpenSSL夹具位于 tests/fixtures |
| 桌面原生派生/文件存储 | `scripts/desktop.ps1 test` 5项PASS；原生参数与独立向量相同、取消结果拒绝、串行限制；真实CAS/占用/恢复竞争及保留旧字节 |
| 三端管理与互通 | `node scripts/test-management.mjs` PASS；Chrome→桌面→Edge→Chrome，保留两份后重导无增长、恶意HTML仅文本、Chrome/桌面显式恢复、桌面改密旧密码拒绝、新密码导出由Edge读取、取消后不解锁且可重试；output/management/results.json |
| 导入后立即搜索 | TASK-009补延迟时暴露确认框先关闭、列表稍后刷新覆盖输入；现保持确认框至刷新结束。`test-action-latency.mjs`同一原失败流程三端PASS，完整管理互通再测PASS；output/latency/first-failure.json与management.json |
| 正式后台生命周期 | `node scripts/test-coordinator.mjs` 两浏览器PASS；真实租约/关闭释放/CAS、子frame管理拒绝、40秒自然休眠后认证恢复、浏览器重启锁定；output/core/coordinator.json |
| 默认15分钟真实闲置 | `node scripts/test-long-idle.mjs` 两浏览器PASS；分别905755/905786ms、后台自然休眠、到期锁定且session key消失；output/integration/long-idle-*.json |
| 真实action填写 | `node scripts/test-sites.mjs` 两浏览器PASS；精确来源、登录名覆盖、多组选择、隐藏/已替换字段拒绝、不自动提交；output/sites/results.json |
| 按站记录 | `node scripts/test-capture.mjs` 两浏览器PASS；关闭不采集、候选加密/去重、确认/丢弃、导航保留旧来源、关闭/锁定清除；output/capture/results.json；原生授权弹窗未操作 |
| JS生产依赖 | 官方npm registry `pnpm audit --prod --json`：11项、0已知告警；output/integration/dependency-audit.json。不是独立安全审计 |
| Rust锁定依赖 | `scripts/audit-rust.py`通过官方OSV查询411个registry包，chrono 0.4.45有一项unmaintained信息提示；当前Windows依赖树及release编译指纹未启用其可选feature。原始查询与判断边界见TASK-009及output/integration/rust-applicability.json，不声称全部依赖无告警 |
| 磁盘假密码特征扫描 | `node scripts/scan-storage.mjs`：任务专用扩展IDB与桌面vault内7种假密码特征0命中；文件列表与次数见output/integration/storage-scan.json。排除个人profile/网页缓存/测试源和截图，不能推出形式化保密证明 |

桌面派生使用 Rust Argon2 0.6.0，扩展仍使用临时libsodium Worker；参数均为Argon2id v19/p1/64MiB/3次/32字节。取消原生计算时立即废弃UI操作，已开始的计算完成后清零释放工作区；不得声称取消瞬时回收。依赖和正常/测试产物分离，生产没有原型probe或预授权测试域。

未覆盖：原生可选权限允许/拒绝/真实撤权弹窗、物理断电和实际系统睡眠/锁屏、全新缺WebView2离线环境、完整外部安全审计。授权弹窗功能测试使用仅本地假站点预授权的隔离扩展副本，生产manifest未增加安装即全站权限。CSP frame-src声明不代替真实发送者校验；子frame拒绝已测，未宣称每次嵌入均被CSP事件阻止。

结论：已测范围未发现未处理的数据丢失、跨源误填、锁定绕过或部分导入问题，恢复链路可运行。TASK-008完成；不等于G-004最终用户验收。
