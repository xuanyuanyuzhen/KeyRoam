# KeyRoam 公共契约与详细设计

- 版本：v1.1-contract；日期：2026-11-29；基线：KR-PLAN-2026-11-29。
- 状态：v1字节、模型、KDF允许表及公开语义已于TASK-003冻结；证据 validation/TASK-003.md。后续不兼容改动必须提升版本。正式产品集成尚未完成。
- 依据：[概要设计](high-level-design.md)、[需求](proposal.md)、[工程选择 E-001～E-005](decisions-product.md)。
- 下面的接口是设计，不是现有源码。改变文件协议、身份或权限语义必须先修订此处与相应测试，避免两端各写一份规则。

## C-001 数据模型与身份

```typescript
type UUID = string; // 小写 RFC 4122 UUID v4，系统安全随机数生成
type IsoTime = string; // UTC、毫秒精度；只用于显示，不用于自动决定冲突胜负
type SiteBinding = {
  origin: string;             // 规范化 HTTPS origin，含非默认端口，无路径/query/hash
  usernameOverride: string | null; // null=使用默认登录名；空字符串不允许
};
type Entry = {
  id: UUID;
  title: string;
  username: string;
  password: string;
  notes: string;
  sites: SiteBinding[];
  createdAt: IsoTime;
  updatedAt: IsoTime;
};
type ImportAlias = {
  sourceVaultId: UUID;
  sourceEntryId: UUID;
  localEntryId: UUID;
};
type VaultPayload = {
  schemaVersion: 1;
  vaultId: UUID; // 当前独立库的身份；导入合并不替换它
  entries: Entry[];
  importAliases: ImportAlias[];
};
```

- 新建本地库创建新 vaultId；条目导出保留 ID。源文件整库导入也是合并到目标库，目标不复制源库的 vaultId 或授权配置。没有目标库时先创建目标主密码，再合并。
- JSON UTF-8；解析深度≤16、对象键数≤32、单段原始JSON字符串≤98,306字符（容纳16KiB备注的转义），超限先拒绝。严格 schema 校验，不执行任何导入代码、不把用户字段渲染为 HTML。每个 schemaVersion 明确字段集合，未知字段/重复 JSON 键/非法 Unicode 不静默丢弃；未来版本返回 `UNSUPPORTED_VERSION`。
- username/password 不 trim、不 Unicode 标准化，按用户输入逐字保持；URL 独立规范化；title 可去首尾空白且非空；notes 允许空；username/password 首版非空。每条可无网站，仍可手动管理/复制。
- 初始安全边界：文件 ≤32 MiB，条目 ≤10,000、每条 sites ≤64、aliases ≤40,000；单用户名/密码各 ≤4 KiB UTF-8、title ≤1 KiB、notes ≤16 KiB。限制出自有限内存、整库重写和畸形输入防护，非用户规模结论；TASK-002/003 测后可版本化调整，超限拒绝整个导入，不截断。
- 自动锁定时长、按站记录授权、UI 偏好属于当前实例设置，不导入、不覆盖另一个入口。允许记录的 origin 列表是扩展本地安全元数据，浏览器本身也可公开该权限列表；不声称这部分加密隐藏。当前状态只以有效浏览器权限与本地启用状态的交集为准。

## C-002 网站规范化与填写资格

使用平台 URL 解析器，只接受 HTTPS；规范化 scheme、IDNA hostname、默认端口，路径/query/hash不参与匹配。拒绝 userinfo、空主机、尾随点主机、通配符、正则及不支持的 scheme；不靠 `includes`/裸 `endsWith` 判断。非默认端口是独立绑定。IDN 展示规范化 ASCII 主机供确认，不能只显示可混淆的 Unicode 名称。域名没有自动通配子域的含义。

同一条 sites 中 origin 唯一；重复关联进入编辑现有绑定，不新增副本。同 origin 多条账号允许并让用户选取，稳定顺序按 title、username、id；匹配组在前，其余作为搜索结果。匹配不会读取或传输密码。

| 绑定 / 当前页面 | 结果 |
| --- | --- |
| `https://login.example.test` / 同源任意路径 | 匹配 |
| 另一个显式绑定 `https://mail.example.test` | 匹配，使用该绑定登录名 |
| 未绑定的 `https://shop.example.test` | 不匹配，用户可在可信 UI 关联 |
| `https://login.example.test.evil.test` | 不匹配 |
| HTTP、`chrome://`、`edge://`、`file://`、opaque URL | 不执行采集/填写，仍可打开密码库并复制 |
| 非默认端口、scheme 改变 | 不沿用现有绑定 |

基线自动化覆盖普通 HTTPS 顶层文档中的可见、启用的账号/密码字段，以及可重定位的动态 DOM 表单；多步骤登录每步由用户点击，不自动推进。遇到多个可行字段组，先让用户选组或退回复制。顶层页面 iframe/closed Shadow DOM、验证码、Passkey、系统原生弹窗不承诺自动识别；展示明确限制，不能假填成功。开放 Shadow DOM、同源/跨源 frame 的扩展支持作为 TASK-006 实测后决定的覆盖项，不能在未测前宣称支持。

该矩阵是 E-002 的保守工程边界，尚非用户逐项确认的网站清单；最终支持范围和不支持场景需在 TASK-009 让用户看到，任何要求扩大时按影响调整，不将已确认的点击填写/按站记录整个功能删掉。

## C-003 加密文件契约（v1 已冻结）

扩展名 `.keyroam`，固定头 64 字节 + ciphertext（含 16 字节认证标签）；不压缩、不加明文网站索引、不做密码“校验哈希”。所有整数无符号小端，解析必须使用精确边界和溢出检查。头部参与 AES-GCM additionalData；算法 ID 等不可信字段必须先通过允许列表后才申请资源。

| 偏移 / 长度（字节） | 字段 | v1 值/含义 |
| --- | --- | --- |
| 0 / 8 | magic | ASCII `KEYROAM` + `0x00` |
| 8 / 2 | formatVersion | 1 |
| 10 / 2 | headerLength | 64 |
| 12 / 1 | cipherId | 1 = WebCrypto AES-256-GCM，tagLength=128 bits |
| 13 / 1 | kdfId | 1 = libsodium `crypto_pwhash_ALG_ARGON2ID13` |
| 14 / 2 | flags | 0；其他值拒绝 |
| 16 / 4 | memLimitKiB | 初始唯一允许 65536（64 MiB） |
| 20 / 4 | opsLimit | 初始唯一允许 3；不是可任意修改的循环值 |
| 24 / 16 | salt | 建库/改主密码时安全随机生成 |
| 40 / 12 | nonce | 每次加密重新安全随机生成，禁止重用 |
| 52 / 4 | ciphertextLength | 包含 GCM 标签，等于文件总长减 64 |
| 56 / 8 | reserved | 全 0；非零拒绝 |

主密码按原始合法 Unicode 文本编码为 UTF-8，不 trim/NFC，不允许未配对代理项。按 R-027，新建或修改主密码至少需要 8 个 Unicode 标量、最多 1024 UTF-8 字节，允许空格并提示使用长口令；导入历史文件不套新建最小长度，只施加解析/资源上限。不能用复杂度规则截断或修改输入。

KDF 输出 32 字节作为 AES 密钥，显式调用 libsodium 算法常量，禁止依赖可能变更的 `ALG_DEFAULT`。kdfId=1 固定 Argon2id 版本 0x13、parallelism=1、无 secret/额外 associated data；内存头字段 KiB 转为 libsodium 的 bytes 时须校验溢出。参数64MiB/3次已通过三宿主独立已知值与资源原型，v1固定，不因内存优化减弱。未来若改变，只接受明确允许的参数组合并更新向量/文档；不接受从文件任意请求内存或 CPU。上游静态调用依据见 research / R-011，TASK-003 再核对所锁定版本。

WebCrypto `encrypt/decrypt` 使用新 96-bit nonce、整个原始 64 字节头作为 AAD、128-bit 标签。用 `crypto.getRandomValues`/上游等效安全 API；不得 Math.random、自造算法或硬编码生产盐/nonce。AAD 以原始头字节传入，不能将解析后 JSON 重编码冒充同一头。

导出复制当前已提交密文快照（或在明确提交后产生新快照），用当前库的主密码解密；导出不是另设一个隐形密码。导出前要求当前已解锁并由用户主动触发，文件名只用日期/随机标识。导入文件密码仅用于临时解密源库；目标合并结果以目标的 salt/密钥重新加密。改主密码创建新 salt 和 nonce，原子替换当前库并销毁旧会话；旧导出仍使用旧密码，必须提示。

文件结构是容器封装，不是自研加密算法；TASK-003 必须用至少一个独立的库/工具路径校验固定测试向量并测试 AAD、nonce、标签和编码。只用相同代码“自己加密再解密”不足以证明协议正确。

## C-004 会话与并发

状态：`EMPTY → LOCKED → UNLOCKING → UNLOCKED → LOCKED`；损坏库进入 `RECOVERY_REQUIRED`。初始化/解锁/修改主密码的失败不替换原库。恢复仅从用户选择的可解密备份进行，不提供重置主密码后自动找回旧数据。

每个会话包含 `generation`、`vaultRevision`、`keyBytes`、`lastActivityMs`、`expiresAtMs`。所有时间单位毫秒。闲置锁定默认 15 分钟。用户可以选择 1～120 分钟或明确选择“永不锁定”。后者取消闲置到期时间，保留时钟异常检查、手动锁定、桌面退出和浏览器重启清会话。切回分钟数即从保存时重新计时。TASK-002 未实现或验证操作系统锁屏即时联动。

有效活动：可信 UI 中输入搜索/编辑、明确选择账号、复制、填写、确认保存/导入/设置。UI 交互事件做节流，不能靠周期 heartbeat 续期。网页浏览/输入、脚本提交、后台查询、展开状态刷新均不续期。

**每次**敏感命令先检查过期/锁定/调用者；异步计算返回后、发布结果或提交前再检查 generation 和 snapshot revision。若正在写入的原子提交在锁定前已发出，允许完成密文写入，但不返回明文；锁定后不得发起新提交。锁定广播清除 UI 明文、未保存草稿、导入计划和候选，不以“正在编辑”无限续命；未保存内容清除规则在 UI 明确提示。

扩展 `storage.session` 明确 `TRUSTED_CONTEXTS`，只存恢复会话需要的密钥/期限/代次及短期加密候选；不存原始主密码、不设 persistent 明文缓存。一个后台协调者串行处理库写入，持久化 CAS 是最后防线，不能仅依赖进程内 mutex。后台消失后按 session 状态恢复；无法证明会话仍有效就锁定。闹钟/定时器只负责及时清除，访问判断不依赖其准时。

同一个进程用单调时间检查；睡眠恢复、时钟倒退、跨后台实例使用 performance.timeOrigin + performance.now() 的共同单调时间轴及墙钟对照；时间倒退或相邻两钟增量差>2000ms保守锁定，系统时钟大幅改变不能延长会话。浏览器会话清除/扩展更新的行为以实测为准。内存会话不是安全硬件，不能承诺拿到浏览器内存的攻击者无法读密钥。

所有 KDF（建库、解锁、源文件导入、改密）同一实例最多一个派生同时运行。扩展在临时 Worker 中计算，结束/取消/页面关闭后 terminate。桌面使用 Rust Argon2id（v19、p1、65536 KiB、3次、32字节输出），由可信窗口发起，原生入口在调度前取得串行占用；取消立即使 UI 操作失效并拒绝晚到结果，但已运行的原生计算需完成后才能清零释放64 MiB工作区。计算与取消确认完成前保持 BUSY，禁止取消后重试造成重叠。可控输入/工作区/取消结果尽力清零，不声称所有IPC或宿主副本均已清除。不能在后台 Worker 循环保活或创建无正当理由的隐藏页面来保住密钥。

扩展多弹窗/管理页通过后台协调者申请一次性 KDF 租约，绑定 UI 文档和操作代次；占用时拒绝第二个派生请求，关闭拥有者或取消时释放。Worker 在持有租约的可信 UI 中运行。`session.unlock` 收到派生结果后须对相同 revision 的密文认证成功才建立会话，不能把“收到了 32 字节”视为解锁成功。清零仅是尽力清除可控缓冲，不作不可取证的保证。

## C-005 存储适配器与恢复

```typescript
interface EncryptedStore {
  read(): Promise<{ revision: string; bytes: Uint8Array } | null>;
  commit(expectedRevision: string | null, bytes: Uint8Array): Promise<{ revision: string }>;
  // 成功=完整替换；不匹配=STALE_REVISION；失败=原快照仍可恢复
}
```

revision 是存储层提交标识，与文件中条目时间无关；不随导出作为冲突胜负依据。扩展 IndexedDB 在同一读写事务中检查 revision、保存旧密文恢复副本、替换 current 和 revision。事务外做 KDF/加密；事务内部无等待外部任务。恢复副本首版仅保留上一个已提交快照，仍是加密数据；限额失败返回错误，不删原库让新写入“通过”。

桌面 Rust 命令限制在应用私有目录中的固定文件；读取/导入外部路径仅使用用户文件选择器返回的句柄/经校验的路径。渲染层不能传任意写入路径；不启用 shell、HTTP 插件、任意 URL 导航或任意 fs 权限。

桌面 commit：取得本产品进程间排他锁 → 重新读取 current 并比较 digest/revision → 同目录写临时密文并 flush → 采用实际支持的原子替换保留上个密文备份 → 成功后更新内存 revision → 清理自己创建的临时文件。TASK-002已用Windows ReplaceFileW（指定backup）、首次MoveFileExW/WRITE_THROUGH及sync_all验证12场景；采用禁止共享的锁句柄。失败后保留文件供显式恢复，不把进程退出测试等同断电耐久保证。第二窗口/进程只激活已有实例或报告库占用，不并发写同一库。

启动只读检查 current/backup/temp；current 损坏时展示恢复界面，不能自动把旧备份当最新成功打开；用户选备份、验证密码并确认后才恢复。备份损坏与无备份必须清楚报错；卸载扩展或删除用户目录会丢失本地库，提醒手动导出。

便携目录遵循D-020：程序旁`keyroam-data/vault`保存密文，`keyroam-data/webview2`保存运行资料；要求程序目录可写，不回退C盘。测试复制程序到独立`.test-data`目录。渲染层不能指定根目录。

## C-006 导入计划、冲突与幂等

```typescript
type ConflictChoice = 'keep-local' | 'use-incoming' | 'keep-both' | 'skip'; // skip仅允许多来源碰撞组
type ImportPlan = {
  planId: UUID; targetRevision: string; sessionGeneration: string;
  sourceVaultId: UUID; sourceDigest: string;
  added: number; skipped: number;
  conflicts: Array<{ conflictId: UUID; localId: UUID; sourceId: UUID; changedFields: string[] }>;
};
// prepareImport: 全文件验证后生成计划；cancelImport: 清除临时密钥/明文；
// commitImport: 所有冲突都有选择且会话/目标版本仍一致时，单次事务提交。
```

条目“相同内容”是 title、username、password、notes、规范化 sites（按 origin 排序并比较 override）逐字相同；忽略 id、createdAt、updatedAt 和 sites 顺序。密码/登录名不标准化。可用临时 hash 索引加速，但 hash 相同仍核对实际内容，不能按域名/用户名猜测同一账号。

对每个源条目依次定位：有效 `importAliases[sourceVaultId, sourceEntryId]` → 同 ID 本地条目 → 完全相同内容条目（仅为去重）。找到内容相同则跳过并记录必要映射；找到身份相同而内容不同则冲突；都没有则新增。不同 ID 的“同网站/同用户名但不同密码”不自动覆盖，可以显示新增提醒，用户显式整理。

三个选择语义：保留本地=不改其内容；导入版本=覆盖内容、保留目标 id/createdAt；保留两份=本地不变，导入副本生成新 ID，并原子保存源身份→新 ID 的映射。映射使同一文件再次导入不会反复产生“保留两份”的副本。仅复制数据而不存映射不满足 AC-006。

预览必须检查整个映射图：两个来源条目定位同一目标且内容不同，不得按遍历顺序连续覆盖。将碰撞列为一组，让用户明确保留本地或至多选择一个内容替换目标，其余选择另存/跳过；尚有矛盾选择时不提交。完全相同的多来源内容可去重并分别记录映射。源条目排序变化不得改变最终计划含义。

映射属于当前库，随其快照加密/备份，但不把导入文件内部的映射直接应用到目标库。映射目标被用户删掉后视为失效，旧文件重导可再新增（符合不传播删除的边界）；预览应指出新增，不能声称旧备份不会复活条目。源文件内重复 ID、同一源键指向矛盾对象、冲突选择不完整全部拒绝，不能任意取最后一项。

计划仅在可信完整管理页的当前解锁会话内存中存活。浏览器/页面关闭、取消、锁定或目标版本变化后失效，需要重新预览；源密码及派生 Worker 用完即释放。用户确认后先构造完整新快照、再单次加密提交；失败不会写一半条目或只写映射。

## C-007 扩展命令与调用者约束

统一结果：`{ok:true,value}` 或 `{ok:false,error:{code,messageKey,retryable}}`；错误不含主密码、账号密码、完整条目/URL query 或密钥。requestId 关联短日志，仅保留操作类/错误码。网页内容一律不作为提示词或执行命令。

| 接口 | 输入/返回 | 调用者/关键约束 |
| --- | --- | --- |
| `session.unlock` | 临时 key、当前快照 revision → 会话状态 | 仅本扩展精确路径的可信 UI；key 不通过网页或外部消息通道 |
| `vault.list` / `vault.get` | query/entryId → 最小列表/编辑对象 | 仅可信 UI；列表不返回 password；解锁后按需读 |
| `vault.save` / `vault.delete` | expectedRevision、完整候选/entryId → 新 revision | 仅可信 UI；全校验和 CAS；删除明确确认 |
| `site.bind` / `site.unbind` | entryId、规范 origin、override、expectedRevision → 新 revision | 仅可信 UI、用户确认，不接受内容脚本直接绑定 |
| `fill.inspect` | 浏览器 tabId → documentId、origin、字段组摘要、短期 token | 由可信 UI 发起，浏览器返回的 URL/发送者信息为准 |
| `fill.commit` | token、entryId、groupId → 写入结果 | token 绑 tab/document/origin/generation，30 秒有效、只用一次；重新校验后才取凭据 |
| `capture.status` | 无用户秘密输入 → 当前文档是否可观察 | 内容脚本可调用；校验 sender.id/tab/document/origin，仅返回布尔与会话代次 |
| `capture.propose` | eventId、generation、字段候选 → accepted/discarded | 内容脚本专用，只能提交自己文档的候选，不能请求任何密码；锁定/未授权拒绝 |
| `capture.confirm` / `capture.cancel` | candidateId、用户选择 → 保存或清除 | 仅可信 UI，提交保存前再校验会话、绑定/密码变更与 CAS |

可信 UI 校验 extension ID、sender URL 精确允许路径、无普通 web tab 来源等组合，不能只判断“同 extension ID”而把内容脚本视作 UI。不开 `externally_connectable`，不接网页 `postMessage` 转发管理命令。内容脚本位于 isolated world；用户填入 DOM 后网页本身可读取，这是填写操作的必要边界。

不注册 `onMessageExternal`/`onConnectExternal` 管理入口；不把省略 `externally_connectable` 当作唯一的来源校验。填写生效点是最后校验后向绑定文档发出单次凭据消息，此前锁定必须拒绝；接收侧仍校验自身文档/字段 token。已投递凭据或系统剪贴板写入不能保证被随后锁定撤回，不将跨进程异步取消描述为瞬时撤销能力。

最小权限候选：`storage`、`activeTab`、`scripting`、`alarms`（辅助清理）、必要时 `clipboardWrite`；按站记录用运行时 `optional_host_permissions`，只请求当前精确 HTTPS 主机。可选声明可能需要广域模式，但不能安装即请求全站权限，也不能把它当执行时放行依据。不使用 `tabs`、`webRequest`、`nativeMessaging`，除非验证发现必要并明确评估范围变化。

浏览器 host permission 与产品 origin 绑定不是同一个粒度：权限模式不能作为端口隔离保证。即使浏览器允许注入同主机其他端口，脚本与后台也必须按 C-002 校验完整 origin；关闭某个 origin 的记录后，不连带取消同主机仍启用的其他 origin，全部关闭时再回收主机权限。授权撤销事件必须刷新本地有效状态。对扩展 UI 的判定使用精确扩展 URL/路径和发送者上下文；管理页可以本身是扩展 tab，不能简单拒绝所有带 sender.tab 的合法 UI。

## C-008 记录候选生命周期

`disabled → enabled/locked → enabled/unlocked → pending → saved/discarded`。按站开关与浏览器权限两者都满足才激活；关联账号不是同意记录。持久注册的脚本在页面启动时只能询问许可，不直接采集；锁定/撤销后清监听器和候选，每次提交再次验证，不能依赖广播及时送达。

不得逐键记录密码。观察器只定位表单，读取值前检查当前代次/有效许可；锁定时没有读取许可。提交与锁定存在竞态时，后台拒绝过期候选，脚本立即清除临时副本；不声称异步广播能瞬时擦除网页原有输入框中的值。后台无法确认来源文档/授权则丢弃，用户可在受支持页面重新操作。

候选只在内存/session 内短暂存在：建议 120 秒 TTL、全实例最多 5 条、每文档 1 条，均为 E-003 的资源上限。session 中候选用当前会话密钥独立 AES-GCM 加密，随机 nonce，AAD 使用固定用途标识、candidateId 和捕获 origin，不能复用库文件解密接口。密码不写日志、磁盘、通知正文或网页提示；真实提交与脚本模拟提交都不自动保存。重复事件用 eventId/documentId 去重，不把同事件重复采集当多条新账号。

跨页跳转前发送候选，以 sender 的旧 documentId/origin校验并关联采集上下文；不能读新标签页 URL 替换源网站。确认界面展示来源，导航后不误绑定新网站；TTL、锁定、取消、权限撤销、浏览器重启均清除。导航快速导致消息丢失时允许明确的“保存当前表单”手动入口，但仍须按站授权和用户确认；不能为了可靠性把密码持续落盘。

现有条目改密时，若它关联多个网站，确认界面说明将修改同一条密码、影响全部绑定；提供“更新此账号”或“另存账号”的选择，不静默改变共享密码。输入账号是 QQ 邮箱并不足以自动归并到 QQ 凭据。

## C-009 错误分类与用户可见行为

| code | 用户可见结果 / 恢复 |
| --- | --- |
| `LOCKED` / `EXPIRED` | 清敏感界面，请重新解锁；不自动重放过期填写 |
| `AUTH_FAILED` | 密码错误或文件损坏，原库不变；不分别泄露密码验证中间状态 |
| `UNSUPPORTED_VERSION` / `INVALID_FORMAT` / `LIMIT_EXCEEDED` | 给出版本或限制类原因，不部分导入 |
| `STALE_REVISION` / `STALE_PLAN` | 刷新或重新预览，用户选择不能套用到新版本 |
| `SITE_NOT_BOUND` / `PERMISSION_DENIED` | 显示关联/权限操作或复制，不能临时广域放行 |
| `DOCUMENT_CHANGED` / `AMBIGUOUS_FIELDS` / `UNSUPPORTED_PAGE` | 不填；明确重新识别/选择/复制路径 |
| `IO_FAILED` / `QUOTA_EXCEEDED` / `CORRUPT_STORE` | 保留原库/恢复副本，给出重试或恢复入口；不报保存成功 |
| `CANCELLED` | 清理临时敏感数据，当前库不变 |

外部文件无自动升级或降级兼容。任何未获 schemaVersion 支持的版本必须拒绝，后续迁移需独立测试。不可用的安全 API、随机数、KDF 或权限机制都必须失败关闭，不回退到明文存储、空密码或无加密“临时模式”。

## v1 冻结说明（TASK-003）

- 冻结范围：64字节容器、Argon2id19/p1/65536KiB/3允许表、AES256GCM/AAD/标签、UTF8/Unicode与模型限额、精确HTTPS origin、C-006身份与组冲突语义。证据见validation/TASK-003.md。
- 冲突组例：源s1/s2均有有效映射到目标t且内容不同，二者同属targetGroupId=t；不能同时use-incoming。可选保留t+另存s1/s2，或选至多一份内容覆盖t，其余保留本地/另存。完全相同来源内容允许去重。源内部importAliases不直接导入目标。
- 重导例：t与源s1冲突，选择keep-both创建n并保存(sourceVaultId,s1)→n；重复导入先命中n，内容相同跳过；源s1后改动与n冲突，不新建第三份。
- 原始密文不包含存储revision；revision由目标存储分配，导入不能沿用来源revision。期限与偏好不进payload。
- 当前验证环境为Win11 22631、Chrome158.0.8127.37、Edge/WebView2 158.0.4370.45，不代表最低支持版本。Q-010阈值仍未确认。

## C-010 桌面浮签、托盘与自启（D-023）

默认关闭行为为收起到屏幕右侧工作区边缘的书签浮签。R-021/R-024/R-027细化：较矮的36×72入口显示K，移入即开始向左伸至64×72，200ms内提高不透明度并显示Key，移出时平滑收回，中途移回可反向伸出；保留左上圆角，仅露出书签左半段、底部斜边延伸至屏幕右缘，右半尾角隐藏，形成书签从屏幕外探出的观感。点击恢复主窗口并聚焦，之后可被其他应用覆盖。尺寸按显示器缩放换算，伸出时先预留绘制宽度，收回动画结束后原生窗口缩回36逻辑像素；同一个WebView切换尺寸/装饰/任务栏状态，不另开常驻渲染器。原生置顶标志可能被外部改变，显示及Windows窗口层级消息核对实际原生状态，不只相信框架缓存，不做常驻轮询。托盘提供打开/收起/锁定/退出；真正退出结束全部产品进程。设置可改为关闭直接退出。

收起立即取消当前派生/导入计划、清除明文DOM和未保存草稿，不延长解锁期限；原会话按15分钟或用户设置自动锁定。展开重新检查状态，已过期则显示解锁；首次登录自启以--bookmark启动，未解锁，不自动读取其他应用网页。首版账号默认排序，自动网址识别后续设计。

关闭偏好保存在程序旁keyroam-data/desktop.preferences。自启默认关，由用户设置显式开启，使用当前用户Run键KeyRoam且值为带引号的当前exe路径和--bookmark；仅当注册表值等于当前安装的完整命令时关闭/卸载才删除，不移除其他安装。界面显示实际读取状态，设置失败不显示成功；真实Windows登录触发需人工验收。所有设置命令沿用可信窗口校验，不接受渲染层传入任意路径/注册表键。
