# TASK-009 本机预览交付与资源验收

## 轻量预览版（2026-12-13）

[轻量版验证记录](UI-LITE-V1.md)包含最终程序、扩展、内存和回退实测。独立便携版与扩展包已交付，安装器仍为旧版。完整验收和 Q-010 定标待完成。

## 历史交付记录

- 更新：2026-12-01；状态IN_PROGRESS。G-004未满足：Q-010内存/支持标准未定，用户未验收。R-025布局已按R-026授权完成真实窗口、三端管理、浮签及安装回归并更新交付包；人工托盘/登录验收见TASK-010。以下历史资源测量日期为2026-11-29。
- 环境：Windows 11 22631、Ryzen 7 5800H、约16GiB RAM；Chrome 158.0.8127.37、Edge/WebView2 158.0.4370.45；release构建，含开发调试连接的隔离测量，不能外推最低配置。

## R-025/R-026 桌面布局与窗口验证（2026-12-01）

用户提供KeyRoam/TraceTime/SaveMyEyes同屏截图并要求参考桌面工具布局；R-025阶段因用户忙，仅做源码和不弹窗检查。R-026明确“方便了，开始窗口验证吧”后，使用工作区.test-data中的独立假库和浏览器资料运行下列真实验证，不读取用户密码库或个人浏览器资料。

修改：桌面专用desktop.css、宿主分支shell.ts和app.ts的导航/表单/账号列表/设置分组；保留密码协议和浮签。无新增UI库、字体下载或运行时。侧栏176px、紧凑表单、账号列表/详情分区、细边高光和680px窄窗适配，具体规范见DESIGN.md。

已通过：TypeScript、相关ESLint、51项核心测试、扩展构建与桌面release候选构建；impeccable静态检测返回空数组（仅该工具规则范围，不代表视觉质量已验收）。18组名义颜色对的静态对比度最低4.72:1，output/desktop-ui-20261201/static-contrast.json。实测候选.tools/artifacts/keyroam.exe，SHA256 b4e79bab657869f4ea49fcd0873aeebd800fc505b98745df24007cd8a98a44e3，3,410,944 bytes。

| 命令 | 结果与证据 |
| --- | --- |
| `node scripts/test-desktop.mjs` | PASS；默认窗口创建页深浅色、关闭所有实际动画、正常关闭退出，WebView2 158.0.4370.45，控制台0；output/desktop-smoke |
| `node scripts/test-desktop-layout.mjs` | PASS；原生窗口实际缩放到380×540及973×725逻辑视口，DPR约1.3。建库不一致提示/Tab和Enter、9条账号选择/搜索/空结果、长列表滚动、窄窗编辑和设置、错误密码、锁定清明文及主题重载持久化，控制台0；output/desktop-layout/results.json及11张截图 |
| `node scripts/test-management.mjs` | PASS；Chrome→Desktop→Edge→Chrome加密互通、CRUD、重复导入/冲突、恢复、改密/旧密码拒绝及取消后重试，控制台0；output/management/results.json |
| `KEYROAM_BOOKMARK_OUTPUT=output/bookmark-desktop-ui node scripts/test-bookmark.mjs` | PASS；短悬停取消/500ms显示Key、原生置顶和遮挡恢复、反复收起/尺寸恢复、单WebView/清明文DOM、真实65秒锁定、设置/冷启动/退出；output/bookmark-desktop-ui/results.json |
| `node scripts/package.mjs` / `node scripts/test-install.mjs` | PASS；更新原路径包、E盘隔离安装/覆盖升级/独立向量解锁/正常退出/卸载保留库，外联0/控制台0；output/install/results.json |

已逐张审阅创建页、账号深浅色、设置深浅色及最小窗口截图：桌面固定导航、列表/详情分栏、选中标记和紧凑表单生效；窄窗改顶部导航，内容和弹层可滚动，无水平截断。浮签截图确认轮廓和Key完整可见。原生Resize helper只接受.test-data下进程，并核对窗口所属PID。不把当前机器DPR的验证外推到其他缩放/多显示器。新资源矩阵/真实系统登录等仍未测试。

原路径交付exe与上述实测候选完全一致。所有摘要、source/dist/release manifest、扩展资产及两个zip白名单/内容核对通过；更新前后现有用户数据282个文件的名称、大小、修改时间一致，未读取内容或打包数据。证据output/install/package-check.json及user-data-metadata-{before,after}.json。当前测试均已退出。

## 交付与安装

`node scripts/package.mjs`生成release/0.1.0-preview；`node scripts/test-install.mjs` PASS：E盘独立目录安装、文件与已测artifact一致、覆盖升级不改库、独立向量真实解锁、产品外联请求0、直接退出策略正常退出、卸载保留密码库。证据output/install/results.json与installed.png。安装器默认自身目录下KeyRoam，可选其他可写目录，无管理员要求，不设置全局PATH；不会自动安装WebView2。

| 产物 | 当前字节数（含第三方说明） |
| --- | ---: |
| 桌面程序本体 | 3,410,944 |
| 扩展zip | 224,965 |
| 桌面便携zip | 1,557,341 |
| NSIS目录安装器 | 1,193,367 |

摘要唯一入口release/0.1.0-preview/SHA256.json。WebView2共用运行时不计入本体体积，缺运行时离线环境未测。没有签名、商店提交或对外发布。附JS与锁定Rust包的许可证文件/清单（Rust清单包含构建和非当前平台依赖的超集），项目自身开源LICENSE未选择。

最后打包已核对source/dist/release三份manifest一致，extension全部功能文件与dist逐字节一致；桌面exe与已测artifact一致，zip包含明确程序白名单，无测试库/profile/工作记录。证据output/install/package-check.json。package.mjs增加manifest过期预检；故意改dist说明后拒绝打包且原交付未动，恢复后正常打包，反例见stale-build-negative.json。

最终安装复测第一次在page.reload等待load时30秒超时；记录final-retest-first-failure.json。加入诊断后的复跑通过，未能复现/确定根因；随后测试改为等待实际解锁首屏再重载，最终安装/升级/解锁/退出/卸载全部PASS，导航记录保存于results.json。没有改生产程序或吞掉超时来使测试通过。

## 内存优先优化及口径

R-024交付追加：书签右端隐藏、展开64×72样式已通过真实浮签回归并更新原路径，新exe SHA256为4981b35100736bcbfde53d9878fafef4c5ed85701fdbaf1fe7ecd2cfa372c13a。安装/升级/独立向量解锁/退出/卸载保留库再次PASS，摘要/资产/zip白名单核对通过；现有用户数据文件元数据未变。证据output/bookmark-edge/results.json及最新output/install/results.json、package-check.json。未重新跑三端管理或资源矩阵，原证据仍注明所测构建。

本节资源矩阵和后面的日常延迟均在R-021浮签修复前测得；最新交付二进制没有重测这组资源数值。output/bookmark-refinement/memory.csv不用于新旧资源结论，不能声称本轮浮签变小就更省内存。

用户R-018未接受候选阈值。保持Argon2id v19/p1/64MiB/3次/32字节；桌面由WASM临时Worker改为原生Rust，独立向量、三端互通、改密/取消全部通过。背景静态色彩渐变、流光限顶部细线，保留玻璃。WebView2 LOW提示主要降低工作集，不能当私有内存已经回收。

1000条解锁，预热1次、随后5次；包含完整UI与自动化点击/等待开销，不是纯KDF。内存为KeyRoam加全部WebView2子进程Private Bytes；50ms睡眠加CIM枚举开销，可能遗漏真正瞬时峰值。每个规模顺序执行；首批DOM最多100行。

| 版本 / 1000条 | 解锁中位 ms | 连续解锁采样峰值 MiB | 解锁30秒末 MiB | 解锁60秒末 MiB |
| --- | ---: | ---: | ---: | ---: |
| WASM + WebView2低内存提示 | 868.51 | 471.62 | 277.21 | 旧测量阶段混入操作，不比较 |
| 原生 + 最终玻璃/托盘版 | 384.00 | 432.80 | 263.48 | 258.61 |

旧WASM证据output/resources/after；最终干净测量output/resources/final-1000-clean。原生早期native/native-detail/native-glass为优化过程，不能替代最终版。final-1000末尾与final-100短暂重叠，共用调试端口导致后者失败，保留原始数据但排除最终结果；脚本已加入排他锁，重复运行反例立即报错，未连接浏览器。

浮签驻留为单WebView复用，1000条库收起后真实等待65秒的末值约303.13MiB私有内存、136.04MiB工作集，其中GPU约194.07MiB；证据output/bookmark/memory.csv。它增加了常驻需求，不能描述为“关闭后零内存”或比主窗口一定更省。尚需长期稳定性/跨DPI/不同显卡环境验证。

最终三种规模均串行完成，真实解锁与搜索PASS，控制台0问题：

| 桌面账号数 | 解锁中位 ms | 5次最大 ms | 全测量阶段采样峰值 MiB | 解锁30秒末 MiB | 解锁60秒末 MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 | 345.79 | 352.23 | 374.02 | 239.79 | 237.27 |
| 1,000 | 384.00 | 854.85 | 432.80 | 263.48 | 258.61 |
| 10,000 | 1605.75 | 1702.80 | 579.43 | 426.44 | 423.43 |

证据为output/resources/final-{100,1000,10000}-clean/desktop.json及对应CSV。全阶段峰值取所有已记录阶段的最大值；100条峰值发生在unlocked-5s，不能仅用unlock阶段的361.40MiB冒充全流程峰值。1000条样本为369.60/854.85/384.00/372.72/848.29ms，有抖动，中位数不是最大延迟承诺。

扩展三个规模均完成1次预热后5次真实UI解锁与搜索，全部PASS、控制台0问题。下表是整个隔离浏览器树的Private Bytes，空白浏览器与一个管理页的条件不同，不能将差值直接归为扩展独占内存：

| 浏览器 / 账号数 | 解锁中位 ms | 5次最大 ms | 空白浏览器末值 MiB | 全阶段采样峰值 MiB | 解锁30秒末 MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chrome / 100 | 362.42 | 387.64 | 289.45 | 629.93 | 366.46 |
| Chrome / 1,000 | 864.72 | 872.08 | 293.54 | 658.72 | 371.71 |
| Chrome / 10,000 | 1876.70 | 1886.55 | 293.59 | 763.71 | 381.30 |
| Edge / 100 | 353.51 | 355.41 | 273.80 | 605.11 | 316.59 |
| Edge / 1,000 | 851.72 | 870.54 | 274.83 | 613.97 | 320.39 |
| Edge / 10,000 | 1872.10 | 1891.09 | 268.89 | 740.25 | 332.20 |

证据output/resources/extension/{chrome,msedge}.json及CSV，100/10000条分别在extension-100/extension-10000目录。调试连接影响后台生命周期，扩展自然休眠与真实15分钟锁定由TASK-008独立证明。以上资源矩阵在最后的导入确认框时序修复前测量，KDF/存储/样式/浮签未变；不能将它表述为最终新二进制完整重跑，后续操作延迟另记。

## 依赖查询

官方npm生产依赖查询11项、0已知告警；OSV查询Cargo.lock中411个registry包，发现chrono 0.4.45的RUSTSEC-2026-0543“unmaintained”信息性维护提示，无CVSS。并非全部依赖零告警，也不是专业安全审计。

chrono来自serde_with的可选依赖；当前Windows normal/build依赖树无chrono，release中serde_with编译指纹只有alloc/default/macros/std，依赖仅serde_core/serde_with_macros。由此判断当前配置未启用该可选依赖。Cargo metadata仍列出chrono节点和可选边，不能仅凭metadata断言参与编译；变更功能/目标后须重新检查。原始查询、详细提示及适用性依据见output/integration/rust-osv.json、RUSTSEC-2026-0543.json、rust-applicability.json、windows-cargo-tree.txt。

## 日常操作时序与延迟

`node scripts/test-action-latency.mjs`三宿主PASS。此测试首次发现导入确认框先关闭、列表稍后刷新会覆盖立即输入的搜索；现在保持确认框至刷新完成。相同失败流程在Chrome/Edge/桌面全部通过，失败记录未删除。该轮二进制SHA256为3163ff3473c04da0454681ac51620c6d323e7180d238f0c0c9dd6adfbb96a815，现已由下述R-021修复包替代。

以下为1000条库、1次预热后5次的中位数/最大值（ms），包括自动化点击、等待和本机下载保存开销；复制为实际写剪贴板后的UI成功反馈，不读取剪贴板；导入是同一1000条文件的重复导入，无新增/冲突，不能当首次批量新增的耗时。

| 宿主 | 搜索 | 导出 | 复制登录名反馈 | 导入预览 | 无变化导入确认 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chrome | 312.34 / 314.86 | 179.76 / 182.78 | 126.34 / 129.72 | 852.10 / 855.35 | 236.37 / 238.46 |
| Edge | 312.42 / 315.34 | 180.71 / 191.21 | 127.39 / 139.15 | 846.97 / 856.57 | 238.03 / 264.06 |
| 桌面 | 245.99 / 319.75 | 186.68 / 190.77 | 143.05 / 153.25 | 861.70 / 928.63 | 470.97 / 517.37 |

原始五样本与截图在output/latency/management.json及同目录，先前51项核心测试、类型/lint、release构建均再次通过。完整首次大批量导入、复杂冲突和不同机器的延迟分布不作承诺。

`node scripts/test-sites.mjs --latency`双浏览器真实action填写及全部原有拒绝用例PASS；1个账号/隔离HTTPS假站，1次预热+5次，弹窗打开至出现匹配的中位/最大值：Chrome154.02/155.86ms、Edge361.94/389.91ms；识别至确认填写完成：Chrome142.38/151.19ms、Edge155.96/193.68ms。包含CDP轮询和自动确认，不能当人类操作时间或1000条匹配耗时，原样本见output/sites/results.json。

修复后`test-management.mjs`完整三端互通/改密/取消/恢复再次PASS，`test-install.mjs`对最终新二进制安装/升级/解锁/退出/卸载再次PASS。最新存储扫描523个专用IDB/vault文件，7种假密码特征0命中，见output/integration/storage-scan.json；不含个人profile且不是形式化保密证明。

## 仍待验收

2026-11-29 R-021交付追加：短浮签/500ms悬停/置顶及尺寸恢复通过TASK-010回归，三端test-management再次PASS。原路径exe更新为SHA256 d36262eb8ea1dfbbe4e8ba290cedd08ddbe094e02268839c0250c2a8045999cd。test-install对该新包安装/升级/独立向量解锁/退出/卸载保留库全部PASS，output/install/results.json与package-check.json为最新。更新前后现有用户数据目录文件大小/修改时间一致，只核对元数据、未读取真实库内容；zip白名单与逐字节核对通过。用户截图工具触发的消失仍需手动复试。

- 原生托盘右键退出、开机自启的真实Windows登录、浮签位置和置顶体验；自动网址识别按用户答复延后。
- Chrome/Edge原生可选权限允许/拒绝/撤销，完整假数据用户流程与玻璃外观。
- 资源阈值、最低支持范围；真实系统睡眠/锁屏、物理断电、全新缺WebView2离线机器。
- 日常操作延迟已补1次预热+5次采样；不同硬件、大库复杂冲突/首次批量新增等更广性能分布未测，不把小样本最大值叫稳定p95。
- 完整源码安全审计、公开分发许可/签名不在当前已完成证据内；已查询的依赖维护提示保留记录，不声称正式发布。
