# 扩展开发指南 · Extending Tactile Grip Lab

本框架采用「安全内核只读隔离 + 统一帧协议 (`version: 1` / `taxels/1`) + 零第三方依赖」设计。你可以在 5 分钟内接入自己的触觉传感器、定制灵巧手拓扑或编写只读分析插件，而无需修改核心估计算法。

---

## 1. 统一命令行入口与零依赖 SDK

```sh
node tools/tactile.js help
node tools/tactile.js info --json
node tools/tactile.js release-check
```

在 Node.js 或 TypeScript 项目中可直接引入统一冻结入口 [src/index.js](../src/index.js)（配套零依赖类型声明 [src/index.d.ts](../src/index.d.ts)）：

```js
const Tactile = require('./src');
const pipe = Tactile.createPipeline(recordingHeader);
const out = pipe.step(frame, frame.t_ms);
const vla = Tactile.Semantic.tokenizeStep(out);
```

所有原有脚本（`tools/live.js`、`tools/replay.js`、`tools/stream.js` 等）均保持 100% 独立兼容。

---

## 2. 接入新厂商触觉传感器（5 分钟上手）

### 第一步：生成传感器适配器脚手架
```sh
node tools/scaffold.js sensor \
  --name my_skin \
  --rows 8 --cols 8 --pitch 2.0 --unit counts \
  --out /tmp/my_skin
```
生成 3 个文件：
- `my_skin_adapter.py`：标准 `taxels/1` JSONL 采集模板（默认 `clock: "unknown"`，绝不伪造缺失 `shear_N`）
- `my_skin_calibration.json`：分段线性标定表（LUT）模板
- `README.md`：测试与标定说明

### 第二步：用保序回归（PAVA）拟合实测标定表
如果你有台架压测 CSV/JSON（原始码值 vs 真实压强）：
```sh
node tools/calibrate.js benchtop.csv --full-scale 4095 --out /tmp/my_skin/lut.json
```

### 第三步：直连只读流水线与实时工作台验证
```sh
python3 /tmp/my_skin/my_skin_adapter.py --frames 50 | node tools/stream.js
python3 /tmp/my_skin/my_skin_adapter.py --frames 200 | node tools/live.js --stdin
```
> 若传感器存在工业 RS485/Modbus-RTU、CAN 2.0/CAN-FD 或多话题时钟不同步问题，可直接参考或复用 [bridges/protocol_codecs.py](../bridges/protocol_codecs.py)。

---

## 3. 适配新厂商灵巧手（Multi-Finger / Dexterous Hand）

框架内置 5 种主流参考构型（`inspire_rh56`、`allegro_uskin`、`paxini_dexh13`、`shadow_5f`、`unitree_dex3`，详见 [src/hand.js](../src/hand.js)）。要定制你自己的灵巧手：

```sh
node tools/scaffold.js hand \
  --name custom_hand \
  --fingers T,I,M,R,P \
  --dof 16 \
  --out /tmp/custom_hand

python3 /tmp/custom_hand/custom_hand_stream.py --frames 40 | node tools/stream.js
```

关键约束：
- `config.model: "multifinger"` 支持 2–16 个触面，两侧（`side: "a"` 与 `side: "b"`）的 `share` 之和必须各自严格等于 `1`。
- 如需在实时工作台显示解剖手形图与欠驱动肌腱冲突告警，可在协议头附加内置 `hand_profile`（或在 `src/hand.js` 中注册新的 `PROFILES` 条目）。

---

## 4. 编写安全隔离的 `TactilePipeline` 插件

[src/pipeline.js](../src/pipeline.js) 将核心 `Advisor` 与 3D 力旋量、初滑候选、柔顺/屈曲分析、灵巧手肌腱分析以及第三方插件组合成统一流水线：

```sh
node tools/scaffold.js plugin --name thermal_guard --out /tmp/thermal_guard
node --test /tmp/thermal_guard/thermal_guard_plugin.test.js
```

**安全边界（不可突破）**：
1. 插件收到的 `ctx = { index, config, frame, result, analyses }` 经过深度冻结（`Object.freeze`），无法篡改 `result.next_N` 或绕过 `BLOCK` / `FAULT`。
2. 插件只能返回只读特征、`{ warn: true, reason }` 或 `{ veto: true, reason }`；触发 `veto` 时 `risk.effective_next_N` 自动撤回为 `null`（绝不等于松手或零力）。
3. `critical: true` 插件若抛出异常，流水线立即按 fail-closed 升级为 `HALT_ADVICE`。

---

## 5. 接入 MuJoCo / Isaac 仿真器与生成 VLA 数据集

```sh
# 3D 接触点云 -> 触觉阵列流
python3 bridges/sim_bridge.py --sim-demo paper-cup --frames 40 | node tools/stream.js

# 自动事件标注 + 多轨 SVG 时间轴报告
node tools/annotate.js examples/dexterous.json --html /tmp/timeline.html --force

# 导出标准 NumPy v1.0 (.npy) 张量与 RLDS JSONL
node tools/export-dataset.js examples/dexterous.json --out-dir /tmp/ds --force
```
