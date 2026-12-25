# 贡献指南

优先欢迎三类贡献：有标定说明的传感器适配器、能复现误判断的最小脱敏记录，以及有独立位移真值的公开试验。请标注数据来源为合成、台架或部署，说明许可、触面坐标、采样率、时间同步和有效范围。

1. 先用最小样例说明问题及期望行为，再修改实现。接口变更同步更新 `docs/PROTOCOL.md`、记录样例与测试；不兼容变更另起协议版本。
2. 在项目根目录执行 `node tools/build.js`、`node --test` 和 `node tools/build.js --check`。若修改实时链路，再运行 `node --test test/monitor.test.js test/sources.test.js test/live-http.test.js test/observer.test.js test/ros-input.test.js` 和 `node tools/verify-browser.js`。不要只改生成的 HTML。对照 `docs/VALIDATION.md` 人工复核显示与操作。
3. 不将执行器写入放在可视化或建议内核里，不把“无建议”当成零力。新增控制策略请说明失效情形、可观测性、饱和处理、延时与撤销路径。实时服务必须保持 loopback、只读和有界缓存。
4. 不提交访问凭据、身份标识、设备地址、专有图纸、人员影像或未授权数据。试验日志放在仓库外；公开样本先做脱敏和授权核实。只提交有权按本项目 MIT 许可发布的原创贡献。

报告问题时，请给出复现命令、软件版本、最小输入、预期与实际输出、是否涉及硬件。涉及人身或设备风险时先停止相关试验，不要求他人以危险操作复现。
