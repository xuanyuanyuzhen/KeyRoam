# TASK-003 契约冻结与独立向量

- 日期2026-11-29；状态DONE，G-003满足。
- 实现：packages/core/src与packages/crypto/src/envelope.ts。字节表遵循C-003，参数固定Argon2id19/p1/65536KiB/3，AES256GCM/96bit nonce/128bit tag，64字节原始头AAD。
- 向量：python tests/fixtures/generate-v1.py，以独立libargon2/OpenSSL生成；无KeyRoam生产实现导入，工具版本记录在v1.json。
- pnpm typecheck/首轮44项pnpm test PASS，新增解析资源限额复测中；三宿主完整文件向量正在构建验证。
- 未完成：密码库正式会话/管理/合并与最终产品验收属于后续任务，资源阈值尚未确定。

## 最终证据

- pnpm check：PASS（45项单元检查，类型/lint/扩展构建）。后来补充别名碰撞契约用例另复测；非产品流程数量。
- python tests/fixtures/verify-ts.py：PASS，独立Python/OpenSSL读取TS生成文件；精确头/AAD/nonce/tag与全部原始字段正确。
- pnpm test:risk --quick：Chrome、Edge、WebView2均 independentFullFile=true，用宿主Worker实际Argon2id派生后读取独立完整文件。控制台错误/警告0，结果output/risk/results-quick.json。
- 反例：临时去掉decrypt的AAD，契约测试确实失败（output/risk/contract-mutation.txt）；finally恢复后45项通过，没有放宽标准。
- v1冻结与碰撞/重导例已写入C-003与文档末节。最低版本和轻量验收未擅自确定。
