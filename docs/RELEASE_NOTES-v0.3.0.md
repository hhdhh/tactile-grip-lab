# Tactile Grip Lab v0.3.0 · 本地候选版

## 这次增加了什么

- **实时只读工作台**。`node tools/live.js --scenario tour` 在 `127.0.0.1` 提供压力热图、逐触面诊断、建议状态、风险事件和录制下载。
- **独立数据源**。`src/sources.js` 处理 UTF-8 JSONL 分片、CRLF、粘包、坏行、行大小限制和文件回放节拍。`tools/synthetic.js` 提供 `tour`、`pour`、`pressure`、`drift`、`fault` 五种软件实验场景。
- **实时可靠性监督**。首帧等待、帧龄、静默过期、序号缺口、重复序号、会话 epoch、EOF、输入故障和风险锁存均有明确状态。心跳不能续建议租约。
- **录制与回放**。实时服务暴露当前片段、上一片段和风险事件。达到帧数或字节上限时分段，续段只按观察模式回放，避免把片段中间截断的数据当成新的抓握控制会话。
- **浏览器保护**。只有新鲜的单调时钟帧和 `HOLD`、`TRIM`、`RAISE` 才能显示建议。`STALE`、`DISCONNECTED`、`BLOCK`、`FAULT`、`OBSERVE`、未知时钟和暂停显示都会撤销建议。
- **可选 ROS 2 输入转换**。`bridges/ros2_input.py` 提供单向 JSON 转换路径。当前环境没有 `rclpy` 和 `ros2`，所以只验证纯转换逻辑，未宣称 ROS 2 运行时可用。
- **保持 v0.2.0 兼容**。原有 `demo.html`、协议 v1、离线回放、数值图像和旧测试继续保留。

## 关键边界

- 本候选版只读，不含执行器写入 API，不向夹爪、灵巧手或机器人发送命令。
- 未连接现场设备、机器人或现场网络。
- `null`、`—` 和无建议都不表示松手、零力或继续使用旧电机命令。
- 压力中心漂移只能触发软件风险锁存，不能直接称为已检测到滑移。
- 触觉印迹匹配只能描述相似接触形状，不能直接称为物体识别。
- 软件和合成数据通过不能代表真实硬件安全，也不能给玻璃容器提供安全夹力。

## 快速体验

```sh
node tools/live.js --scenario tour
```

打开 `http://127.0.0.1:8765/`。按 `Ctrl-C` 停止。要观察断流保护，可以让场景结束或停止服务，页面应分别进入 `EOF` 或 `DISCONNECTED`，建议显示 `—`，最后一帧保留为历史数据。

## 接入路径

```sh
node tools/live.js --stdin
node tools/live.js --file examples/mixed.jsonl
python3 examples/live.py --frames 7 | node tools/stream.js
python3 bridges/ros2_input.py --convert-stdin < examples/mixed.jsonl
```

实时输入需要先发送一个协议头，再按 JSONL 每行发送一帧。使用 `clock: "monotonic"` 时，帧的 `now_ms` 由同一进程接收时钟维护。无法建立可信时钟映射时，桥接器使用 `clock: "unknown"`，结果保持观察模式。

## 已验证与未验证

已验证范围包括 Node.js 离线单元测试、实时 HTTP/SSE 服务、两个客户端和慢客户端、停流与重连、浏览器 DOM 状态、压力图更新、风险事件导出、原离线页面、Python 标准库样例、JSONL 转换和 2250 组参数扫描。

ROS 2 实际运行时未验证，因为验收环境没有 `ros2` 命令、`rclpy` 包或 `/opt/ros`。没有进行真实传感器标定、玻璃杯抓取、执行器控制、材料强度、真实初滑或抓取成功率测试。
