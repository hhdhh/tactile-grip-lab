# Tactile Grip Lab · 系统全景架构与安全不变量规范（v0.4.0）

> **性质声明**：Tactile Grip Lab 是**零第三方依赖、严格只读**的机器人触觉感知与自适应抓握研究框架。全仓不含执行器写入路径，未经过真机标定或硬件安全认证；任何 `next_N: null`、`safe_N: null`、`recommended_N_valid == 0` 或告警状态**永不代表松手、零力或复用旧指令**。

---

## 1. 六层架构与 28 核心引擎映射

所有 28 个核心引擎均由统一 SDK 入口 [src/index.js](../src/index.js) 冻结导出，并由 [src/index.d.ts](../src/index.d.ts) 提供零依赖 TypeScript 类型声明。

| 架构层 | 核心引擎模块（`src/*.js`） | 核心职责 |
|---|---|---|
| **L1 · 协议、标定与阵列健康** | `input`, `sources`, `health`, `lab`, `monitor`, `transfer` | `version: 1` / `taxels/1` 解码、安装旋转、单调 PAVA LUT（禁止静默外推）、40 Hz 单调时钟租约监督、坏点/热零漂自检修复（`>15%` fail-closed）、面积守恒跨传感器物理重映射与在线零漂/弹性体老化再标定 |
| **L2 · 多指接触力学与 3D 力旋量** | `grip`, `wrench`, `hand`, `fingerprint` | `observe`/`pinch`/`tripod`/`multifinger`（2–16 指）保守摩擦与抗扭预算、6D 静力平衡与 8 面内接摩擦锥、5 大灵巧手拓扑与欠驱动肌腱冲突、跨传感器 9×9 物理指纹与 2D PCA |
| **L3 · 闭环物理、柔顺与热触觉** | `incipient`, `physics`, `compliance`, `texture`, `thermal` | 核心-边缘平滑差分初滑候选、软弹性体库仑粘滑动力学沙盒、接触面积柔顺刚度辨识与薄壁屈曲锁存、Hann-FFT 微振频谱、Carslaw-Jaeger 瞬态热蓄积系数辨识与 72°C 防烫硬否决 |
| **L4 · 灵巧操作、双臂与精密任务** | `manipulation`, `bimanual`, `visuotactile`, `assembly`, `estimator`, `cable`, `exploration` | 重力旋转走廊与换指步态、双臂安全交接状态机、视触遮挡信息滤波、Whitney 轴孔插装防楔紧、1D 贝叶斯未知 $\mu$/质量/质心辨识（$\mu_{\mathrm{safe}} \le \mu_0$）、DLO 柔性线缆 2D PCA 随动、环形 GP 主动触觉探索（NBV） |
| **L5 · 预测控制、安全护盾与全周期相态** | `worldmodel`, `shield`, `lifecycle`, `sim2real`, `pipeline` | 200 ms 短视界预测世界模型与 Smith Predictor 时延补偿 MPC、确定性 CBF 控制障碍安全护盾（7 类硬否决）、全周期取放接触相态状态机与防空中误放安全互锁（`APPROACH → SAFE_RELEASE`）、Sim-to-Real 硬件域随机化蒙特卡洛压测（Wilson 95% CI）、冻结上下文安全插件管线 |
| **L6 · 具身智能 VLA / MCP 语义层** | `semantic` | 28 引擎全模态离散词元（`<STATE:...>` / `<SHIELD:...>` / `<THERM:...>` / `<EXPLORE:...>` / `<PRED:...>` / `<XFER:...>` / `<PHASE:...>`）与中英接地摘要 |

---

## 2. 跨语言零依赖桥接矩阵

| 目标运行环境 | 入口文件 | 核心能力 | 自动化一致率 / 验收 |
|---|---|---|---|
| **Node.js 24 / TypeScript** | [src/index.js](../src/index.js) · [src/index.d.ts](../src/index.d.ts) | 全部 28 引擎 + 统一 CLI [tools/tactile.js](../tools/tactile.js) | `node tools/tactile.js release-check`（13 门禁 / 189 单测） |
| **嵌入式 C99 / C++17 (`ros2_control`)** | [bridges/tactile_grip_core.h](../bridges/tactile_grip_core.h) · [C_EDGE_GUIDE.md](C_EDGE_GUIDE.md) | 纯栈分配、0 `malloc`：`tgl_project_canonical`（面积守恒 `< 1e-9 N`）、`tgl_pad_features`、`tgl_pinch_step`、`tgl_multifinger_step`（2–16 指）、`tgl_worldmodel_observe`（Smith Predictor MPC）、`tgl_lifecycle_step`（全周期防空中误放状态机）、`tgl_shield_filter` | `gcc -std=c99 -Werror` & `g++ -std=c++17 -Werror` 零告警 + 跨语言数值一致率 |
| **Python RL / VLA / 工业总线** | [bridges/tactile_gym_env.py](../bridges/tactile_gym_env.py) · [bridges/tactile_train.py](../bridges/tactile_train.py) · [bridges/protocol_codecs.py](../bridges/protocol_codecs.py) | 5 任务 Gymnasium 兼容环境（含 Safe-RL `shield=True` 与 75 ms 时延 `delayed_pour_mpc`）、零依赖 ARS-v2 训练器、Modbus-RTU / CAN-FD / MuJoCo 桥 | `test/gym-env.test.js`、`test/train-rl.test.js`、`test/protocol-codecs.test.js` |
| **AI 智能体 MCP 服务端** | [bridges/mcp_tactile_server.py](../bridges/mcp_tactile_server.py) | 15 个严格只读 stdio JSON-RPC 2.0 工具 | `test/mcp-server.test.js` |
| **离线单文件与 40 Hz 实时工作台** | [demo.html](../demo.html) · [tools/live.js](../tools/live.js) | 28 个离线交互预设（严格 CSP、无外链）+ `127.0.0.1` 仅 `GET` 实时手掌/预测/语义工作台 | `node tools/tactile.js verify`（Chrome 159 桌面+窄屏）+ `stream-bench` |

---

## 3. 强制执行的安全不变量（Fail-Closed Contract）

1. **零第三方依赖与无外链**：仓库严禁引入 `package.json`、`node_modules` 或外部 CDN；离线 `demo.html` 与所有 SVG 报告均执行严格 `Content-Security-Policy`（无外部 URL，报告页零 `<script>`）。
2. **回环只读与租约撤回**：[tools/live.js](../tools/live.js) 仅监听 `127.0.0.1`，所有非 `GET` 请求返回 `405`，跨域 `Origin` / 非法 `Host` 返回 `403`；超过 `100 ms` 未收到新鲜单调时钟帧即进入 `STALE`，立即清空建议与 `worldmodel` / `semantic` 实时对象（`/semantic.json` 返回 `404`），心跳包永不续租。
3. **空建议安全语义**：`next_N: null`、`safe_N: null`、`recommended_N: null`、`recommended_N_valid == 0` 表示**暂停建议 / 保持或交由独立硬件安全监督器接管**，绝不表示零力、松手或重放过期指令。
4. **保守单调收紧原则**：
   - 未知物体在线摩擦辨识强制 $\mu_{\mathrm{safe}} = \min(\mu_{p05}, \mu_0)$，只收紧不乐观放松；
   - 柔顺防压溃锁存只下调限值不上调限值；
   - 短视界世界模型仅保守外推增载（$\dot{T}_+ \ge 0$）与摩擦衰减（$\dot{\mu}_- \le 0$），在滑移与尖点过压冲突时返回 `HORIZON_INFEASIBLE`；
   - 热触觉温差不足（$< 2.5^\circ\text{C}$）诚实拒识，高温表面立即触发 `THERMAL_BURN_HAZARD` 硬否决。
5. **诚实数据分层**：[examples/trials.csv](../examples/trials.csv) 保持空白表头，绝不伪造物理实验记录；[tools/eval-trials.js](../tools/eval-trials.js) 严格拒绝空表并强制输出研究原型免责声明。

---

## 4. 一键验收与真机过渡路径

- **本地 13 门禁总检**：`node tools/tactile.js release-check`
- **端到端浏览器验收**：`node tools/tactile.js verify`
- **本机回环 HTTP/SSE 延迟与安全守卫压测**：`node tools/tactile.js stream-bench`
- **可复现论文产物包导出**：`node tools/tactile.js paper-bundle --out-dir /tmp/tactile-paper --force`
- **迈向真机台架**：先按 [VALIDATION.md](VALIDATION.md) B/C 节逐项填写机械硬限位、参考测力计标定与独立急停放行表，再使用 [tools/eval-trials.js](../tools/eval-trials.js) 统计真实台架试验结果。
