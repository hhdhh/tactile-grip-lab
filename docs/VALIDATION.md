# 验收记录与台架计划

[首页](../README.md) · [数据协议](PROTOCOL.md) · [空白试验表](../examples/trials.csv)

**结果分层：本项目只验证软件计算和浏览器交互。没有真实机器人、玻璃杯、摩擦标定或成功率数据。** 示例读数均由函数生成或手工构造。以下数值为复现断言，不是实机安全阈值。

## A. 软件验收

在项目根目录使用 Node.js 24 执行 `node --test`。再运行 `node tools/build.js --check` 核对网页与参考内核一致。无网络依赖。测试覆盖压力积分、中心位置、摩擦变化、横向剪切、缺失信号、非有限值、乱序、过期、几何变化、限值冲突、三指分担、支撑减力、回放和数值图像。

### 当前分支本地实测记录（基于 v0.3.0 持续开发）

验收环境为 Ubuntu Linux x86_64，Node.js `v24.20.0`，Python `3.14.9`，Google Chrome `159.0.8154.58`。实际执行结果如下：

| 检查 | 对应命令 | 实测结果 |
|---|---|---|
| 一键发布候选门禁总检 | `node tools/tactile.js release-check` | 全 12 项门禁通过（零依赖审计、27 核心引擎 + `src/index.js`/`src/index.d.ts`、历史 `v0.3.0` 完整保留、2250 扫参、12 任务策略竞技场 `100/100`、100 Hz 压测、对抗性 VLA 安全护盾 `100%` 合规、Sim-to-Real 域随机化压测、主动触觉探索 GP-NBV、短视界世界模型 MPC、跨传感器物理迁移与在线再标定、全量单测） |
| 完整 Node 测试 | `node --test --test-reporter=spec` | `184` 项通过，`0` 失败，`0` 跳过（覆盖 27 核心引擎、面积守恒跨传感器迁移与在线再标定、短视界世界模型与 75 ms 时延补偿 MPC、C99/C++17 单头文件六接口一致率、本机回环 HTTP/SSE 端到端压测、台架试验统计评估器、12 任务策略竞技场、6 报告论文产物包导出、CBF 安全护盾与 Safe-RL 护盾环境、热触觉防烫、Sim-to-Real 域随机化、主动触觉 GP-NBV 轮廓重建、统一 SDK 与 `.d.ts`、Python Gymnasium 5 任务 RL 桥与零依赖 ARS 训练器、实时 `/semantic.json` 与 `/showcase` 租约安全、14 工具只读 MCP、A/B 回放差异、实时压测与工业总线编解码） |
| 跨传感器物理迁移与在线再标定 | `node tools/tactile.js transfer` | 4 类异构传感器（`16×24` 光学 / `4×4` uSkin / 老化漂移 `6×8` FSR / 增益偏差 `3×3`）映射到 `12×12 @ 2.5mm`：朴素迁移 `50%`（MAE `0.533 N`）→ 面积守恒投影 + 在线再标定 **`100%`**（MAE **`0 N`**，纯重映射力守恒 `< 1e-9 N`），支持 `--latex` 与零脚本 CSP `--html` 报告 |
| 短视界触觉世界模型与 MPC | `node tools/tactile.js worldmodel` | `75 ms` 执行时延 4 场景对照：开环 `0%` → 强反应式基线 `50%` → Smith Predictor + 200 ms 预测 MPC **`100%`**（平均提前 `+50 ms` 介入、杯沿冲突零过压 fail-closed），支持 `--latex` 与零脚本 CSP `--html` SVG 报告 |
| C99 / C++17 单头文件跨语言一致率 | `node --test test/c-parity.test.js` | `gcc -std=c99 -O2 -Wall -Wextra -Werror` 与 `g++ -std=c++17 -O2 -Wall -Wextra -Werror` 零告警通过；`examples/pinch.json`、5 指 `examples/dexterous.json`（含抗扭预算与 `uncertainty_N`）、120 帧对抗性 CBF 护盾及 75 ms 时延短视界世界模型 MPC（湿滑衰减零掉落 + 尖点冲突 `875 ms` 同毫秒 fail-closed）与 JS 内核高度一致（零堆分配、单步 `< 5 μs`，见 [C_EDGE_GUIDE.md](C_EDGE_GUIDE.md)） |
| 本机回环实时 HTTP/SSE 端到端压测 | `node tools/tactile.js stream-bench` | 7 触区 `inspire` 场景实时回环实测：`39.2 Hz` SSE（`dt p50=20.31 ms`, `p99=41.41 ms`）、`GET /status.json` `p99=0.785 ms`、`GET /semantic.json` `p99=0.269 ms`、`/showcase` 无脚本 CSP、`POST /status.json -> 405` 全通过 |
| 台架试验 `trials.csv` 统计评估 | `node tools/tactile.js eval-trials examples/trials-synthetic-demo.csv` | 严格拒绝空白 `examples/trials.csv`；在明确标注 `synthetic_demo` 示范表上输出 Wilson 95% CI、TP/FP/FN、提前量中位数与最差峰压/滑移极值（支持 `--latex` / `--json`） |
| 对抗性 VLA 幻觉安全护盾 | `node tools/tactile.js shield` | 裸 VLA 幻觉策略合规率 `48.3%`（`18` 掉落 / `40` 过压 / `18` 变化率违规 / `21` 硬否决击穿）→ 接入 `TactileSafetyShield` 后合规率 **`100.0%`**（`0` 掉落 / `0` 过压 / `0` 变化率违规 / `0` 否决击穿） |
| Sim-to-Real 硬件域随机化压测 | `node tools/tactile.js sim2real` | 240 次配对仿真（4 工况 × 20 试验 × 3 策略，seed=2026）：开环 `0%`、静态名义 `41.3%`（综合风暴 `0%`）→ 自适应+CBF 护盾 **`100.0%`（Wilson 95% CI `[95.4, 100]`）**；支持 `--latex` 与零脚本 CSP `--html` 报告 |
| 主动触觉探索与轮廓重建 | `node tools/tactile.js explore` | 12 次触探预算（4 类隐藏几何）：顺序扫描 RMSE `2.73 mm` / 随机触探 `1.59 mm` → GP-NBV 主动触探 **`0.50 mm`**（不确定性收敛 `91.6%`），精准输出避开把手的安全对向抓握轴与极坐标 SVG 报告 |
| 热触觉材质辨识与防烫 | `node tools/tactile.js thermal` | `7/7 (100%)` 场景通过：5 类热蓄积系数档位准确分离、`72°C` 热咖啡杯触发 `HOT_SURFACE_HAZARD` 并联动 CBF `THERMAL_BURN_HAZARD` 硬否决、`33.4°C` 同温物体诚实拒识（`INSUFFICIENT_DELTA_T`） |
| 离线页面构建一致性 | `node tools/build.js --check` | 通过，离线 `demo.html` 与源码构建一致（含 27 预设分组导航、解剖手形图、2.5D 地形、物理沙盒、柔顺防压溃、手内旋转+FFT、双臂交接+VLA、坏点修复、视触融合、精密插装、在线贝叶斯辨识、线缆 PCA 随动、VLA 安全护盾、热触觉材质与防烫、主动触觉 GP-NBV 探索、短视界预测世界模型 MPC、跨传感器面积守恒迁移） |
| 参数组合扫描 | `node tools/sweep.js` | `2250` 组通过，`BLOCK 1472`、`OBSERVE 350`、`RAISE 154`、`HOLD 146`、`TRIM 128` |
| 12 任务策略竞技场 | `node tools/tactile.js arena` | 12 项闭环任务梯度通过：`Full-Stack Tactile Lab 100/100 (12/12)` > `Advisor + Incipient Peel 33/100 (4/12)` > `Static Friction Advisor 17/100 (2/12)` > `Open-Loop Fixed Force 0/100 (0/12)` |
| 纳秒级实时性能压测 | `node tools/tactile.js stress --frames 400` | 4 条主链路全部通过 100 Hz (`< 10 ms`) 实时预算：768 taxels `p99 < 0.08 ms`（>55 kHz）、1920 taxels 5 指 3D `p99 < 0.25 ms`（>20 kHz）、全栈 + VLA `p99 < 0.15 ms`（>25 kHz）、实时监测摄入 `p99 < 0.25 ms`（>13 kHz） |
| 打包清单校验与空目录解包 | `node tools/package.js --check` | 通过，显式清单 `165` 个文件（不含 `.git`，独立空目录解压复跑全套 12 门禁全部通过） |
| JSONL 混合输入与 A/B 差异 | `node tools/tactile.js diff --input examples/pinch.json --mu-a 0.65 --mu-b 0.28` | 4 帧对比通过：一致率 `25%`，最大 `required_N` 差 `4.188 N`，B 策略提前介入 `225 ms` |
| 5 指灵巧手诊断与回放 | `node tools/doctor.js examples/dexterous.json` | 4 帧通过：`RAISE=2, HOLD=1, BLOCK=1`，首拦截为第 4 帧 `CONE`（关键触面 `P`），`max_skew=2 ms`，`hardware_validated: false` |
| 多策略抓握基准评测 | `node tools/benchmark.js` | 6 场景 × 3 策略软件对照通过：局部过压场景 0 过压帧（对比固定 6 N 省力 `+74.7%`）、五指加水 0 摩擦锥越界帧、30 mm 偏心 60/60 检出 3D 倾覆告警且其余 5 场景 0 误报 |
| 多厂商 Python SDK 与工业总线 | `python3 bridges/protocol_codecs.py --demo <inspire-modbus\|xela-can> --frames 5 \| node tools/stream.js` | 非线性 FSR LUT、uSkin CAN/CAN-FD、因时 Modbus-RTU CRC-16、MuJoCo 3D 接触投影与 12 工具只读 MCP 服务端均通过验证 |
| 合成源默认与有限帧 | `node tools/synthetic.js` 及 `node tools/synthetic.js <pressure\|pour\|drift\|dexterous\|inspire> --frames 5` | 无参默认启动 `tour`；各 5 帧有限命令均输出 6 行（1 协议头 + 5 帧） |
| ROS JSON 转换 | `python3 bridges/ros2_input.py --convert-stdin < examples/mixed.jsonl \| node tools/stream.js` | 4 个输出帧通过，保留采集时间并强制 `clock: unknown`、全程 `OBSERVE`、`next_N: null` |
| 浏览器端到端验收（全 27 预设 + 实时工作台） | `node tools/verify-browser.js` | 桌面（`1440×900`）与窄屏（`390×844`）全绿通过：覆盖全部 27 个离线预设（含 CBF 安全护盾、热触觉防烫、主动触觉 GP-NBV、短视界预测世界模型 MPC 与跨传感器面积守恒迁移）、40 Hz 解剖手形与实时世界模型预测、停流/重连/缺帧定位；控制台错误 `[]`，零横向溢出，全部关键截图已完成目视核验 |
| 多客户端与有界性 | `node --test test/live-http.test.js test/monitor.test.js test/sources.test.js` | 慢客户端不阻塞正常客户端（上限 12 SSE 客户端），录制默认上限 5000 帧或 8 MiB，输入上限 10 MiB |

上面的帧龄与停流发现时间是本机合成/管道源与本机服务的工程测量，不是硬实时承诺。浏览器端到端检查已沉淀为零第三方依赖脚本 [tools/verify-browser.js](../tools/verify-browser.js)，可通过 `--screenshots <目录>` 导出核验截图。

ROS 2 运行时未验证。当前环境没有 `ros2`、`rclpy` 或 `/opt/ros`，当前仅验证了无 ROS 依赖的 `--convert-stdin` JSON 转换和错误拒绝路径。

| 操作 | 复现断言 |
|---|---|
| 打开 `demo.html` → 双指夹杯 | 每侧 4.00 N、目标约 3.43 N、最小余量约 0.93 N，保持 |
| 切到摩擦下降 | 原始夹力不变，余量约 0.13 N，建议补力。勾选反馈后趋近 5.15 N 并保持 |
| 局部过压 | 合力仍是 4 N，单格峰值触发否决。色标可饱和，数值不截断 |
| 三指对握 | 分别为 4、2、2 N，各自热图，需求是单侧而非每指相同 |
| 仅法向压力 | 显示接触，不给防滑余量与下一步参考 |
| 有支撑减力 | 初始 5 N，勾选后逐步降低，在目标上方的容差区停止；无支撑时不减力 |
| 滑移报警 | 反馈禁用；验证注入路径而非检测精度 |
| `node tools/replay.js examples/pinch.json` | 依次得到 RAISE、RAISE、HOLD、BLOCK。实际记录可自行变化，不是执行器轨迹 |
| `node tools/image.js examples/pinch.json 0 L left.png` | 3×3、16 位单通道，中心值 5000；文件已存在时拒绝覆盖 |
| 导出当前帧后重新导入 | 单帧显示相同的接触读数；因首帧 `Δt=0`，不复现导出前的增量和历史 |

### v0.2 专项回归

| 实验 | 应观察到 | 不可据此声称 |
|---|---|---|
| 「杯中加水」启用反馈 | 2.943 N 在 3 秒内增至 4.443 N，单侧从 4.00 N 调至约 5.18 N | 能称重或已模拟真实液体 |
| 「接触漂移」使用默认参数 | 左指高利用率与持续同向位移共同触发 `MOTION_RISK`，有原始触发时刻；导出片段再导入可定位首个拦截 | 已经实测初滑 |
| 双指夹杯记一个标签，暂停时原帧再记另一个名称 | 两标签冲突，显示未知；改变布局也拒识 | 能识别物体材质 |
| 导入 `mixed.json` 与 `mixed.jsonl` | 两指法向力均为 4 N，首帧左指余量 0.47 N，末帧 −0.23 N 且 `BLOCK/CONE` | 实验得到的摩擦系数或抗扭半径 |
| Python 示例接流工具 | 七帧 0→1.5→0 N，全程 OBSERVE，不会推算切向力 | 支持特定厂商总线 |

请同时验证负例：手指时间不齐、时钟重复、读数满量程、只有扭矩没有半径、动态片段丢失载荷、漂移反向、单帧噪声。覆盖见 [input](../test/input.test.js)、[feedback](../test/feedback.test.js)、[matcher](../test/matcher.test.js)。

### 参数组合回归

运行 `node tools/sweep.js`。它交叉组合两种抓取模型、五个摩擦系数、五种质量、九档初始法向力和五种传感或支撑条件，共 2250 组。每组用两帧检查基本不变量：过限或信号不足不给增量、无支撑不减力、有建议时满足力范围、摩擦余量及单步变化率。该扫描不代表真实样本量，也不测量抓取成功率。

## B. 真机前必须填写的放行表

任何空白项均表示**未放行**。参数需要由工装、设备和目标物体的风险评估确定，不沿用网页默认值。先验证物理隔离、防落承托、独立停止和安全恢复。未通过时只做离线计算。

| 项目 | 建议证据 | 预设通过条件（试验前填写） | 状态 |
|---|---|---|---|
| 机械边界 | 允许接触区、衬垫、硬限位、偏载、失电响应 | 单面力、峰压、力矩、压入量限制及保护裕量 | 未验证 |
| 标定 | 参考测力计，升降载荷，多位置、多温度 | 允许偏差、串扰、漂移、有效工作域 | 未验证 |
| 摩擦 | 不同试片、载荷与表面状态的重复起滑测试 | 下界计算方法、覆盖范围、最差条件 | 未验证 |
| 时间 | 传感采集到驱动响应的统一时钟日志 | 最大时差、端到端延迟、抖动和丢帧容限 | 未验证 |
| 夹持 | 独立位移和角度真值、损伤检查 | 最大位移、角度、允许损伤和任务完成率 | 未验证 |
| 故障 | 拔除信号、卡值、饱和、错误指序、执行器无响应 | 无越界增力，独立处理超时与断电，不意外释放 | 未验证 |
| 复位 | 守护器记录和人工复位试验 | 解除原因、确认支撑后才可恢复，无旧指令重放 | 未验证 |

## C. 怎样设计可比较的试验

1. 先用防跌落工装与非易碎试片。固定接触几何、速度、载荷和衬垫，随机交替固定夹力、仅法向控制和触觉余量控制。每组独立重复，记录所有尝试和中止。按目标置信度和允许事件率事先确定样本量。
2. 标记每个试次滑移真值的起始时间。先冻结位移阈值、持续窗口与报警匹配规则；按事件而非逐帧计数。提前量为 `真值起滑时刻 − 首次有效报警时刻`，正数表示提前。分别报告误报、漏报与提前量分布。干预阻止滑移后的试次不能直接当作无滑动负样本。
3. 独立划分物体、日期及表面批次；逐环境报告样本数与置信区间。零次跌落不代表风险为零。记录最大力、局部压力、滑移和掉落后果，不以平均值掩盖极端情况。
4. 对不确定性使用保守预算。例如每指采用 `μ_low × max(N测 − ε_N, 0) − (‖T测‖ + ε_T)`，另外为时延期间可能增加的载荷留量。v0.2 可用 `uncertainty_N` 为两个分量指定相同误差；不含时延补偿，不能把演示中的正余量作为放行依据。
5. 增加反例：某根手指的摩擦预算不足但总和足够；杯底尚有支撑；负载偏心或旋转；手指软胶发生形变；摩擦下降和尖点过压同时出现。目标不可行时先减小运动载荷、恢复支撑或换接触方式，不能无条件加力。

`examples/trials.csv` 只有表头，没有伪造实验。每次尝试一行，`split` 为标定、调参或盲测分组；布尔列建议 true/false，未知留空并在 notes 解释。时间使用同一试次的单调毫秒；记录原始序列的相对路径。不要公开设备序列号、内部地址或人员视频。