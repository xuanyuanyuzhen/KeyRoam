# TASK-006 网站匹配与点击填写

- 2026-11-29；`node scripts/test-sites.mjs` → Chrome/Edge PASS。使用本地HTTPS服务器、虚构域名/账号、隔离profile中的临时证书忽略标志；没有安装系统信任或访问真实账号。
- 真实浏览器action弹窗（不是普通网页仿真）：精确匹配置顶、本站登录名覆盖、可见启用字段、隐藏密码字段忽略、input/change事件、没有自动提交；多组必须选择；识别后替换字段拒绝；未绑定网站不能填写；取消/确认网站关联。
- 证据：output/sites/results.json、*-filled.png、*-popup.png；源/端口/IDN等纯规则另由tests/contract.test.ts覆盖。
- 修复：真实action弹窗的sender没有tab/frameId；允许精确popup路径的无tab发送者，仍拒绝有frame的子文档，并用frame-src none禁止UI嵌入子页。测试使用原始CDP控制浏览器未暴露给Playwright的action target。
- 支持范围：顶层普通可见表单；单步/多步骤需要每次点击；iframe和Shadow DOM未支持；字段多义/不支持时退回复制。文档/代次绑定与30秒令牌限制在代码执行前检查；已投递到DOM的值不能随后撤回。
