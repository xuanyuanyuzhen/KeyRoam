# TASK-005 管理与文件互通

- 2026-11-29；状态：三宿主闭环已通过，网站功能尚未包含。
- `node scripts/test-management.mjs` → PASS：真实Chrome、Edge扩展及WebView2；不同主密码独立建库；新增/编辑/搜索结构、密码默认隐藏、恶意HTML作为文本；Chrome→桌面→Edge→Chrome文件往返；重复导入无副本；冲突保留两份后重导不增长；扩展/桌面恢复旧副本；原生桌面退出0；控制台0问题。
- 证据：output/management/results.json、*.keyroam虚构数据、chrome-dark/light/narrow、msedge-dark/light/narrow、conflict-preview、desktop-imported/recovered截图。
- de-slop：沿用DESIGN.md单层玻璃/四档字号，移除工程壳宣传说明；检查宽/窄截图后将详情复制操作放入同行，减少纵向空白；来源内容不加装饰。before-shell.png保留前态。
- 边界：首轮截图桌面缩放跟随Windows；没有把CSS玻璃称为系统整窗透明。完整规模内存/长期等待、填写与记录、正式打包仍在后续任务。
