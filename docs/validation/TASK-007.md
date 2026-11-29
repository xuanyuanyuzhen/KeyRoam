# TASK-007 按站记录与确认

- 2026-11-29；`node scripts/test-capture.mjs` → Chrome/Edge PASS；生产代码不变，隔离副本manifest只预授予本地假站点https://login.example.test/*。
- 覆盖：未开启记录时即使已有浏览器权限也无候选；提交后session仅加密候选；重复提交不增加；确认才保存；丢弃不改密码库；真实表单导航后保留旧文档来源；关闭记录清候选且停止；锁定不接受记录；重开密码库读到已确认账号。
- 证据：output/capture/results.json、*-saved.png；测试中没有真实账号，源文件没有按键监听。
- 实现：动态顶层脚本，精确origin与浏览器权限交集；候选最多5条、每文档1条、120秒；独立用途AAD/随机nonce加密到TRUSTED_CONTEXTS session；清除与广播、闹钟清理；SPA/不可靠提交可手动保存完整可见表单。
- 原生授权弹窗及真实撤销浏览器可选权限仍NOT_RUN，保留到TASK-009用户验收；已验证产品关闭记录不依赖浏览器成功回收权限。computer-use规则禁止自动接受安全/隐私权限请求，未绕过；生产manifest没有host_permissions或常驻全站内容脚本。
