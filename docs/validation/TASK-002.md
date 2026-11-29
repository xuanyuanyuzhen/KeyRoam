# TASK-002 有界风险原型

- 日期：2026-11-29；状态 DONE（G-002 满足，有限原型）。代码仅在 experiments 中，未接入密码产品。
- 门槛：TASK-001/G-001 已通过。假数据、专用浏览器 profile、独立 WebView2 目录；不读取个人资料。

## 算法与宿主（执行中）

- 独立向量由本机 Python argon2-cffi 21.3.0 与 cryptography 43.0.0 生成；Argon2id v19、65536 KiB、3 次、p=1，AES-256-GCM/128-bit tag。固定密码/盐/nonce 仅为公开夹具，含空格、中文和组合字符。源码 experiments/risk/generate-vector.py。
- 临时 Worker 使用锁定 libsodium-wrappers-sumo 0.8.4；每次完成/取消 terminate，向量输出传回后清零可控字节。CSP 保持禁止 unsafe-eval；未把成功 round trip 当独立校验。
- pnpm build:risk、pnpm build:risk:desktop 已通过；pnpm test:risk 首轮三宿主 PASS；自然休眠/时钟补测已通过。不得将原型通过写为全部 T-001/T-003 完成。
- 原型构建暂占 .tools/target/release/keyroam.exe；工程壳另存 .tools/artifacts/keyroam-scaffold.exe。标准 pnpm build:desktop 会恢复正常产品构建，原型页面不通过普通构建发货。

## Windows 原子替换

- 命令 powershell -NoProfile -File scripts/test-atomic.ps1，12 个真实文件系统场景 PASS（含备份轮换、目标可读但替换失败），结果 output/risk/atomic-results.json。
- 独立 Rust 探针使用 Windows ReplaceFileW（带上一快照 backup），首次文件 MoveFileExW WRITE_THROUGH，写入 sync_all，锁文件禁止共享。
- 在 temp 前、半写、写完、flush 后、替换前、替换后、清理后直接终止探针，重读均为完整旧/新快照；替换后备份为旧快照。锁占用/文件占用失败保持旧快照；第二次旧版本提交拒绝。
- 只证明本机 NTFS 与注入进程退出，不等于断电耐久性、所有 Windows 文件系统或完整产品恢复流程。当前使用可辨认的合成字节测试存储原子性，不是账号/凭据。

## 未完成

- 已完成三宿主算法/存储、浏览器强制后台重启/重启锁定、内容脚本隔离和资源初测；原始 CDP 自然休眠及受控时钟异常补测通过，见 output/risk/idle-results.json 与 results-quick.json。
- 协议冻结、完整会话/管理/合并、真实 15 分钟等待及所有产品验收均未完成。

## 首轮资源与边界

| 宿主 | KDF 中位 / 最大（ms） | 私有内存 idle / 采样峰值 / 约60秒（MiB） |
| --- | --- | --- |
| Chrome 158.0.8127.37 | 179.8 / 190.5 | 370.9 / 450.2 / 不作精确归因 |
| Edge 158.0.4370.45 | 175.5 / 201.6 | 334.6 / 413.3 / 不作精确归因 |
| WebView2 158.0.4370.45 + KeyRoam | 160.2 / 167.9 | 168.0 / 254.6 / 193.2 |

- 原始数据 output/risk/results.json 与对应 CSV。每宿主预热一次再取5次 KDF 样本；只是派生计算，不是完整解锁。
- 浏览器为隔离整个进程树，对照无扩展约290.8/263.0 MiB；包含打开原型页面/共享进程，不能声称是扩展独占内存。首轮 after-60s 末端尚混入生命周期测试的新页面，不能用末值比较扩展回落；后续脚本已区分 lifecycle 阶段。
- 桌面原型 exe 3,353,088 bytes，不含 WebView2 运行时；扩展原型 zip约195KB。均不是最终产品包。
- 采样间隔约0.5秒加 CIM 开销（实际约0.8秒），采样峰值是观测值，可能低于瞬时真峰值；没有声称资源达标。
- Q-010 用户 R-018 选择优先进一步降低内存，未采纳候选数值；正在对比最小化回收与界面优化。
- 系统锁屏即时联动当前不实现/不承诺；不增加 idle/WTS 权限来冒充已验证。原型检查双时钟期限、倒退及暂停分歧；实际系统休眠/物理断电/15分钟等待仍属后续集成证据。

## 补测、失败与资源优化进行中

- pnpm test:risk --quick：三宿主通过，实际观察到 WebAssembly instantiate/Instance 成功（仅typeof存在不足以证明用到WASM）；双时钟与取消测试通过。Chrome/Edge异常时间立即锁定。
- node scripts/test-idle.mjs：Chrome/Edge关闭可信UI后40秒Service Worker目标消失，唤醒后新的bootId且有效会话恢复；无后台debugger附着。首次Playwright附着造成35秒仍活跃，不作产品保活失败；原始CDP消除了测量干扰。
- 使用每轮新测试profile，避免旧版后台脚本被复用。原始CDP内存测量有浏览器初始化/背景服务干扰，只用于证明休眠，不把差分视作扩展独占内存。
- 桌面拟用微软官方ICoreWebView2_19 MemoryUsageTargetLevel在最小化时Low/恢复时Normal；官方说明这是best effort，可能换页，故分别记录Private Bytes与Working Set，不宣称private必降。官方页面已只读HTTP获取，web搜索未返回正文。
- 资源优化前对照在缩小/恢复/KDF后收到CloseMainWindow=True，但12秒未退出；原型正常退出之前已通过，该新增压力路径暂FAIL。仅终止本任务自己的进程32660以解除测试等待。需要复现区分测试连接和应用问题，不能因强制结束报正常退出。

## 内存优先调整与 G-002 结论

- 用户选择 R-018 已明确优先降低内存，不采纳初轮阈值。UI去掉超大重复扫光、缩小blur、隐藏/关闭时释放动画；双浏览器截图与交互回归PASS。
- node scripts/test-desktop-memory.mjs：固定启动时 HWND 后，原生最小化/还原/WM_CLOSE均成功；此前 MainWindowHandle 在最小化状态不稳定导致测错窗口，不是以强杀代替退出。两个对照进程退出码均0。
- 对照含应用全部WebView2子进程。改动前最小化Private 191.97MiB / Working Set 377.55MiB，采用官方低内存提示后175.14MiB / 302.55MiB；恢复后Private176.93MiB，正常模式恢复且代码可运行。可见空闲172.48 vs 176.56MiB，不声称活跃窗口已显著改善。证据 output/risk/desktop-memory-comparison.json。单次对照，不冒充统计稳态。
- 结论：KDF/CSP/实际WASM与WebCrypto、受限session/重启/自然休眠、取消/多UI、真实IDB和Windows替换可行，取得资源数据且用户偏好已登记。G-002满足。
- 保持未覆盖：OS锁屏即时联动、真实系统睡眠/断电、完整15分钟等待、完整产品/大库及最终阈值验收；都不把原型外推为通过。
