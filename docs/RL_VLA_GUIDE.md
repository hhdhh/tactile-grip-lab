# 具身智能、强化学习与 VLA 触觉全链路指南

> **边界声明**：本指南覆盖的所有强化学习环境、训练脚本、词元化器、数据集导出器与 MCP 接口均运行于本机离线仿真或只读观察模式，不包含真机硬件标定验证或执行器写入接口；`next_N: null` 永不代表松手或零力指令。

---

## 1. Python Gymnasium 兼容触觉 RL 环境（零第三方依赖）

[bridges/tactile_gym_env.py](../bridges/tactile_gym_env.py) 通过本地 `stdin/stdout` JSONL 管道驱动 [tools/gym-worker.js](../tools/gym-worker.js)，确保 Python RL/VLA 代码与 Node.js 核心引擎共享 100% 相同的接触力学模型，无需安装 `gymnasium` 或 `numpy`：

```sh
python3 bridges/tactile_gym_env.py --demo
```

支持 5 项连续控制触觉任务：
- `wet_slip_catch`（7 维观测 / 1 维动作）：Cattaneo-Mindlin 局部剥离与湿滑突变抢先补力
- `peg_in_hole`（6 维观测 / 3 维动作）：Whitney 轴孔插装柔顺纠偏与防几何楔紧
- `soapy_mu_lift`（8 维观测 / 1 维动作）：未知肥皂湿滑玻璃在线贝叶斯摩擦辨识与稳握
- `cable_follow`（6 维观测 / 3 维动作）：基于指腹 2D PCA 脊线提取的 S 弯柔性线缆随动
- `delayed_pour_mpc`（8 维观测 / 1 维动作）：75 ms 执行/总线时延下湿滑衰减叠加增重，含 `TactileWorldModel` 趋势观测量与 Safe-RL 护盾支持

```python
from bridges.tactile_gym_env import TactileGymEnv

# 标准模式或开启 Safe-RL CBF 安全护盾模式（shield=True 防止恶意动作空中误放或过压）
with TactileGymEnv('wet_slip_catch', shield=True) as env:
    obs, info = env.reset(seed=42)
    obs, reward, terminated, truncated, info = env.step([-0.5])  # 护盾将自动拦截并记录 info['shield']
```

---

## 2. 零依赖 ARS 强化学习策略训练与未知种子泛化

[bridges/tactile_train.py](../bridges/tactile_train.py) 使用纯 Python 3 标准库实现 **ARS-v2（Augmented Random Search）+ 零点保持 RMS 归一化 + 风险厌恶 CVaR 验证选择**，从盲控基线（0/5 失败）出发训练紧凑线性-tanh 策略并导出可审阅 JSON 权重：

```sh
# 一次性训练全部 5 大触觉任务并在 5 个未见种子（100..104）上评测泛化能力
python3 bridges/tactile_train.py --env all --iters 22

# 保存单任务权重并在独立进程复测
python3 bridges/tactile_train.py --env wet_slip_catch --iters 20 --save /tmp/wet_policy.json --force
python3 bridges/tactile_train.py --eval /tmp/wet_policy.json
```

---

## 3. VLA 离散语义词元、实时 `/semantic.json` 与 `.npy` / RLDS 数据集

- **离线批量导出 NumPy v1.0 `.npy`（`float32` 张量 + `uint8` 掩码）与 RLDS JSONL**：
  ```sh
  node tools/tactile.js export examples/dexterous.json --out-dir /tmp/tactile-rlds --force
  ```
- **在 Node.js / TypeScript 中直接生成接地 VLA 词元与双语摘要**：
  ```js
  const Tactile = require('./src');
  const pipe = Tactile.createPipeline(recordingHeader);
  const step = pipe.step(frame, frame.t_ms);
  const sem = Tactile.Semantic.tokenizeStep(step);
  // sem.token_string => "<STATE:RAISE> <RISK:INTERVENE> <3D:BALANCED_12/12> ..."
  ```
- **实时只读 HTTP 拉取（仅 `127.0.0.1`、`GET`、严格遵守租约）**：
  启动 `node tools/live.js --scenario inspire` 后，`GET http://127.0.0.1:8765/semantic.json` 在 `LIVE` 期间返回实时词元与阵列健康分；一旦进入 `STALE` / `DISCONNECTED` 立即返回 `404`。

---

## 4. 确定性触觉 CBF 安全护盾（RL / VLA 策略输出包络滤波）

[src/shield.js](../src/shield.js) 提供 `TactileSafetyShield`，可部署在任意神经网络策略（RL / VLA / LLM）的力建议输出之后，确保输出始终满足只读物理安全不变量（`safe_N: null` 永不代表松手）：

```sh
# 运行 4 类神经策略幻觉（空中误放 / 过压尖峰 / 变化率抖动 / 无视硬否决）对抗基准
node tools/tactile.js shield
```

```js
const { Shield } = require('./src');
const shield = new Shield.TactileSafetyShield({ limit_N: 8.0, limit_Pa: 120000, rate_N_s: 8.0 });
const out = shield.filter(proposedForceN, {
  phase: 'free', current_N: 4.2, required_N: 3.5, peak_Pa: 52000,
  advisor_state: 'HOLD', buckling_latched: false, tendon_conflicts: 0
});
// out.status: 'PASS' | 'CLAMPED' | 'VETOED'; out.safe_N: number | null
```

---

## 5. 14 工具只读 MCP JSON-RPC 2.0 服务端

[bridges/mcp_tactile_server.py](../bridges/mcp_tactile_server.py) 无需任何第三方 SDK，可直接通过 stdio 接入任意支持 MCP 协议的 AI 智能体，暴露 14 个只读工具：
1. `tactile_framework_info`（27 引擎、灵巧手与柔顺物体元数据）
2. `tactile_doctor`（记录时序、标定与坏点体检）
3. `tactile_annotate_recording`（`TactilePipeline` 自动分段与风险标注）
4. `tactile_audit_repo`（零依赖、回环安全、CSP 与 27 引擎审计）
5. `tactile_policy_arena`（12 任务多域闭环策略竞技场）
6. `tactile_replay_diff`（单/双记录 A/B 策略差异分析）
7. `tactile_stress_profile`（纳秒级吞吐与 p99 实时延迟压测）
8. `tactile_gym_benchmark`（Python 5 任务触觉 RL 基准对比）
9. `tactile_shield_audit`（对抗性 VLA 幻觉 CBF 安全护盾合规审计）
10. `tactile_thermal_eval`（7 场景瞬态热触觉材质蓄热系数与高温防烫评测）
11. `tactile_sim2real_audit`（Sim-to-Real 硬件扰动蒙特卡洛域随机化压测与 Wilson 95% CI）
12. `tactile_active_explore`（主动触觉环形 GP 轮廓重建与信息增益 NBV 触探评测）
13. `tactile_worldmodel_eval`（75 ms 时延短视界触觉世界模型与 Smith Predictor MPC 基准评测）
14. `tactile_sensor_transfer`（4 类异构传感器面积守恒跨阵重映射与在线零漂/老化再标定评测）
