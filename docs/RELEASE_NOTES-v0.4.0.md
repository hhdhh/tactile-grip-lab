# Tactile Grip Lab v0.4.0 · 28 核心引擎、灵巧手 3D 力旋量、短视界 MPC 与具身触觉智能工作台

> 基于已发布的 [v0.3.0](RELEASE_NOTES-v0.3.0.md) 持续研发，保持零第三方依赖、`version: 1` / `taxels/1` 向后兼容、离线单文件与本机回环只读安全边界。仍为研究软件，未经真机标定或硬件闭环验证，不包含执行器写入接口，不提供玻璃容器安全夹力。

## 这次增加了什么

### 1. 可靠性修复（源自 v0.3.0 交接基线）
- **缺帧事件 1-based 会话帧号对齐与防跨会话定位**（`src/monitor.js`、`web/live.js`、`web/view.js`）：`MISSING_SEQUENCE` 准确指向发现缺口的有效帧（保留源序号 `seq` 与缺失数 `missing`）；无帧时记 `frame_no: 0`；导出 `locateEvent(recording, event)` 与 `describeEventLocation(snapshot, event)`，严禁将旧会话或已轮转出的事件定位到新会话，不可定位时明确提示。
- **合成源无参默认启动修复**（`tools/synthetic.js`）：支持无参默认启动 `tour`，以及 `--frames N`、`<scenario> N`、`<scenario> --frames N`，严格校验非法参数。
- **零依赖浏览器端到端验收脚本**（`tools/verify-browser.js`）：基于 Node.js 24 原生 `WebSocket` + 本地无头 Chrome CDP，自动覆盖桌面（`1440×900`）与窄屏（`390×844`）停流、重连、缺帧定位、`drift` 离线回放、5 指实时 2.5D、3D 偏心倾覆与灵巧手解剖工作台。

### 2. 多厂商传感器标定与适配层
- **安装旋转与分段线性标定（LUT）**（`src/input.js`）：`taxels/1` 兼容新增 `rotate_deg`（`0/90/180/270`）与 `unit: "counts"` 下的共享/逐格分段线性标定表 `lut`，严格单调且禁止静默外推（`OUT_OF_RANGE`）。
- **保序回归（PAVA）标定拟合器**（`tools/calibrate.js`）：从含噪声/迟滞的台架 CSV/JSON 数据自动拟合单调 `lut` 并输出 RMSE、最大误差与重复性迟滞跨度。
- **只读记录与标定诊断 CLI**（`tools/doctor.js`）：一键体检 `v1`/`taxels/1` 记录的帧间隔裕量、序号缺口、触面时差、疑似卡死格点、接近满量程告警与受力模型状态。
- **多厂商 Python 参考适配器**（`bridges/sdk_adapter.py`、`bridges/hand_adapter.py`）：提供非线性 FSR、三轴磁敏 uSkin、光学触觉阵列及 5 大主流灵巧手构型的零依赖 Python 标准库接入模板。

### 3. 通用灵巧手适配与欠驱动肌腱分析
- **通用对向多指抓握模型 `multifinger`**（`src/grip.js`、`examples/dexterous.json`）：支持 2–16 个自定义 ID 与分担权重（两侧之和分别等于 1）的平行对向多指配置，完整复用逐指 `contacts` 收紧、抗扭预算、`CONTACT_FLOOR` 与续段自动降级 `observe`。
- **多厂商灵巧手拓扑与肌腱冲突内核**（`src/hand.js`）：内置 `inspire_rh56`（6-DOF 五指+耦合中节+掌心）、`allegro_uskin`（16-DOF 四指三轴）、`paxini_dexh13`（13-DOF 四指+掌心）、`shadow_5f`（20-DOF 五指）与 `unitree_dex3`（7-DOF 三指+掌心）名义参考构型，自动分类抓握类型（精抓/全掌包络）、做只读等效肌腱力矩投影并检出欠驱动 `TENDON_CONFLICT`。
- **交互式解剖手形触觉工作台**（`web/view.js`、`demo.html`、`web/live.js`）：离线与 40 Hz 实时工作台均支持渲染手掌+五指解剖压力分布、肌腱耦合连线与冲突告警，并支持 `--scenario inspire` 7 触区实时流。

### 4. 物理闭环粘滑动力学沙盒与工业协议编解码层
- **软弹性体与库仑粘滑物理闭环沙盒**（`src/physics.js`、`demo.html` 预设「物理闭环沙盒」）：零依赖集中参数 1D 耦合动力学仿真，内建加水增重与液体晃动加速度、一阶电机滞后、Hertz 接触斑随法向力变化、静/动摩擦切换（`μ_k < μ_s`）与 Cattaneo-Mindlin 外缘局部剥离。实测可量化初滑预警提前量（`lead_time_ms`），并直观复现湿滑突变（`μ: 0.55 → 0.30`）下开环定力滑脱掉落 vs `Advisor + 初滑抢先补力` 零掉落截停。
- **工业总线与多话题协议编解码器**（`bridges/protocol_codecs.py`）：纯 Python 标准库实现 `InspireModbusCodec`（Modbus-RTU `0x03` 寄存器解码与标准 CRC-16/Modbus 校验，异常/坏校验快速失败）、`XelaCanCodec`（CAN 2.0 8 字节与 CAN-FD 64 字节三轴 `(fx, fy, fz)` 聚合及 `twist_Nmm` 计算）与 `MultiTopicSynchronizer`（跨总线/多话题触面时间戳严格对齐与超偏丢弃），其 `--demo` 输出可直接通过管道接入 `tools/live.js --stdin` 与 `tools/replay.js`。
- **柔顺物体刚度辨识、屈曲防压溃引擎与 MuJoCo/Isaac 3D 接触桥接**（`src/compliance.js`、`bridges/sim_bridge.py`、`demo.html` 预设「柔顺防压溃」）：融合接触面积-法向力增长律（$\Delta A/\Delta N$）与可选位移编码器，识别高柔顺体（草莓）、高刚度脆壳（蛋壳）与薄壁纸杯壁面屈曲失稳（支持无编码器纯触觉「面积骤增+峰压回落」检出并锁存停夹，严格只收紧不放松限值）；提供零依赖 3D 接触点云到触觉阵列的精确力守恒投影桥接（含 MuJoCo 懒加载钩子）。

### 5. 3D 力旋量、初滑候选、跨传感器指纹与 VLA 数据集链路
- **3D 抓取力旋量与保守内接摩擦锥**（`src/wrench.js`）：计算 6D 静力平衡残差、8 面内接摩擦锥余量与 12 轴覆盖率，检出平面模型盲区中的偏心倾覆力矩（如 30 mm 偏心约 88.3 N·mm）。
- **核心-边缘平滑差分初滑候选检测器**（`src/incipient.js`）：通过光滑二次权重分离粘着核心与外缘裙边，抑制刚体平移、法向加减压与单帧噪声，仅输出候选信号（非滑移真值）。
- **跨传感器物理触觉指纹与 2D PCA**（`src/fingerprint.js`）：9×9 物理毫米重采样 + 10 维旋转/分辨率不变特征，支持异构传感器跨分辨率空间几何比对与实时 2D PCA 散点投影。
- **2.5D 交互立体压力地形 + 摩擦锥雷达 + 可选触觉听觉化**（`web/view.js`、`web/live.js`）：零 WebGL 纯 Canvas 2D 实时拖拽旋转 3D 压力山峰与默认静音的 Web Audio 提示音。
- **多策略基准评测、SVG 研究报告与 VLA 数据集导出**（`tools/benchmark.js`、`tools/report.js`、`tools/export-dataset.js`）：6 场景 × 3 策略软件消融对比、无脚本单文件 SVG 研究报告，以及纯 JS 生成的标准 NumPy v1.0 `.npy` 张量（`float32` + `uint8` 掩码）与 RLDS JSONL 导出。

### 6. 可扩展插件管线、统一 CLI、开发者脚手架与自动事件标注时间轴
- **安全隔离插件管线与多源风险融合**（`src/pipeline.js`）：`TactilePipeline` 将核心 `Advisor` 与 3D 力旋量、初滑候选、柔顺/屈曲、灵巧手肌腱分析及自定义只读插件组合成统一流水线；插件仅接收深度冻结上下文（`Object.freeze`），无法篡改 `next_N` 或绕过 `BLOCK`/`FAULT`，支持 `critical` 异常 fail-closed 与显式 `veto` 降级为 `HALT_ADVICE`。
- **统一 CLI 与 5 分钟开发者脚手架**（`tools/tactile.js`、`tools/scaffold.js`、`docs/EXTENDING.md`）：一条命令查询框架能力（`node tools/tactile.js info`）并一键生成可运行的自定义传感器适配器（`taxels/1` + LUT）、多指灵巧手流模板与 `TactilePipeline` 插件及配套单测。
- **自动事件标注与可点击彩色回放时间轴**（`tools/annotate.js`、`demo.html`）：自动对记录分段并输出无脚本多轨 SVG 时间轴报告；离线实验台回放面板新增 `#replayTrack` 彩色帧状态时间轴条，支持点击跳转任意帧。

### 7. 手内灵巧操作规划、FFT 触觉微振频谱与一键健康审计
- **手内重力旋转走廊与多指步态重抓规划**（`src/manipulation.js`）：计算受控重力旋转的安全法向力走廊 $[N_{\min,\mathrm{slide}}, N_{\max,\mathrm{pivot}}]$（几何不可行时 fail-closed 返回 `null`），并在多指灵巧手上评估单指抬离后剩余手指的 3D 力封闭与摩擦余量，禁止抬离唯一对向拇指并排序安全换指候选。
- **零依赖 Hann-FFT 触觉微振与表面纹理频谱分析**（`src/texture.js`）：去直流加 Hann 窗计算单边功率谱、主频、频谱质心、Wiener 平坦度与高频占比，区分平滑静接触、周期条纹、宽带粗糙与高频微滑颤振（不冒充材质身份）；已在离线实验台集成「手内旋转与纹理」预设（`demo.html`）。
- **一键全仓架构与零依赖安全审计**（`tools/audit.js`、`node tools/tactile.js audit`、`docs/ARCHITECTURE.md`）：自动核验零第三方依赖、回环仅 `GET` 安全约束、离线 CSP 无外链、`demo.html` 构建同步、168 文件打包清单与 28 个核心引擎加载状态，并沉淀六层架构与安全不变量规范文档。
- **统一 SDK 入口、零依赖 TypeScript 类型声明与一键 13 门禁发布总检**（`src/index.js`、`src/index.d.ts`、`tools/release-check.js`、`demo.html` 预设分组导航）：冻结导出全部 28 个核心引擎并提供完整 `.d.ts` 类型提示；`node tools/tactile.js release-check` 一键串联审计、SDK 类型、历史 `v0.3.0` 资产保护、2250 扫参、13 任务策略竞技场、100 Hz 压测、对抗性 VLA 安全护盾、Sim-to-Real 域随机化、主动触觉探索、短视界世界模型 MPC、跨传感器物理迁移、全周期取放相态互锁与 189 项全量单测；离线实验台提供 28 预设 5 组分类筛选（与 28 核心引擎 1:1 对应）。
- **40 Hz 实时工作台全栈进化（阵列健康 + 短视界世界模型预测 + 实时 VLA 语义流 + 在线全景门户）**（`src/monitor.js`、`tools/live.js`、`web/live.html`、`web/live.js`）：实时监督器同步输出多触面最差健康分、200 ms 短视界预测（`TTS_ms` / 最差余量）与 VLA 离散词元流（含 `<PRED:...>`），新增严格回环仅 `GET` 的 `/semantic.json`（过期/断流立即返回 `404` 并清零工作台预测条，绝不输出过期词元）与零脚本严格 CSP 的 `/showcase` 全景架构门户。
- **零依赖 Python Gymnasium 兼容触觉 RL / VLA 环境桥与 ARS 策略训练器**（`bridges/tactile_gym_env.py`、`tools/gym-worker.js`、`bridges/tactile_train.py`、`docs/RL_VLA_GUIDE.md`）：纯 Python 标准库提供标准 `reset`/`step` 接口驱动 5 大连续控制物理任务（`wet_slip_catch`、`peg_in_hole`、`soapy_mu_lift`、`cable_follow`、`delayed_pour_mpc`，支持 Safe-RL `shield=True` 护盾模式）；内置零依赖 ARS-v2 + CVaR 风险厌恶策略训练器，可从 0/5 盲控出发在全部任务（含 75 ms 时延 `delayed_pour_mpc`）上训练出 5/5 (100%) 未知种子泛化策略并导出可复现 JSON 权重。

### 8. 双臂协同、视触融合、精密插装、在线辨识、柔性线缆随动与全栈 VLA/MCP
- **双手触觉协同与 fail-closed 交接状态机**（`src/bimanual.js`、`demo.html` 预设「双手协同与交接」）：支持双臂共搬载荷均衡与水平对抗拉扯检测（`INTERNAL_TENSION_CONFLICT`）；交接时要求接手方独立承担满载且连续通过稳固驻留校验后才许可交出方放手，若中途接手打滑或双臂拉扯，立即锁存 `HANDOVER_ABORT_HOLD` 禁止放手。
- **视触跨模态信息滤波与遮挡恢复**（`src/visuotactile.js`、`demo.html` 预设「视触融合遮挡」）：精度加权融合视觉位姿与亚毫米触觉接触几何，相机遮挡时平滑将权重移交至触觉（`>98%`）显著抑制误差；视觉过期幻觉时按马氏距离（$> 3\sigma$）检出 `VISION_TACTILE_CONFLICT` 并鲁棒降权。
- **工业精密轴孔插装防卡滞与防楔紧引擎**（`src/assembly.js`、`demo.html` 预设「精密插装防卡滞」）：基于 Whitney 准静态插装理论实时计算卡滞比 $J$ 与两点接触几何楔紧区，输出只读横向/倾角柔顺纠偏提示，对比盲推楔紧自锁（轴向力飙升 $>20\text{ N}$）与触觉柔顺轻柔到位。
- **未知物体在线物理参数辨识引擎**（`src/estimator.js`、`demo.html` 预设「未知物体在线辨识」）：47-bin 离散 1D 贝叶斯滤波融合静粘着下界与初滑剥离/微滑上界观测（含局部三对角扩散防滞后），同时在线估计未知质量 $\hat{m}$ 与偏心质心偏移 $\widehat{\mathrm{CoM}}$，并强制执行保守安全不变量 $\mu_{\mathrm{safe}} = \min(\mu_{p05}, \mu_0)$（只收紧、不乐观放松）；在肥皂湿滑玻璃（$\mu^*=0.24$）与油膜金属（$\mu^*=0.18$）仿真中相比静态 $\mu_0=0.50$ 实现零掉落稳握。
- **柔性线缆（DLO）触觉随动与防卡结引擎**（`src/cable.js`、`demo.html` 预设「线缆触觉随动」）：通过指腹压力场 2D 空间矩（PCA）实时提取线缆偏心、朝向倾角、脊宽与线性度，输出只读居中纠偏导引，遇线结张力突变（`SNAG_STOP`）或连接器宽脊（`PLUG_REACHED`）立即 fail-closed 停滑防拉断。
- **确定性触觉控制障碍安全护盾（CBF Safety Shield）与 Safe-RL 护盾环境**（`src/shield.js`、`tools/shield-bench.js`、`tools/gym-worker.js`、`demo.html` 预设「VLA 安全护盾」）：位于任意 RL / VLA / LLM 策略与建议输出边界之间的零依赖安全滤波层，严格执行 7 类硬否决（含高温烫伤硬否决 `THERMAL_BURN_HAZARD`）、物理不可行包络 fail-closed、悬空防误放底线、过压预测上限与变化率屏障；对抗性神经幻觉基准测试将安全合规率从裸 VLA 的 `48.3%` 提升至 **`100.0%`**，并在 Python `TactileGymEnv(..., shield=True)` 中防止恶意空中误放策略导致掉落。
- **瞬态热触觉材质蓄热系数辨识与防烫引擎**（`src/thermal.js`、`tools/thermal-bench.js`、`demo.html` 预设「热触觉材质与防烫」）：基于 Carslaw-Jaeger 半无限双体接触热传导模型（$e=\sqrt{k\rho c_p}$）从指腹温降与瞬态热流推断 5 类候选材质档位（高导金属/不锈钢/玻璃陶瓷/木塑/绝热泡棉），温差不足（$<2.5^\circ\text{C}$）时诚实拒识（`INSUFFICIENT_DELTA_T`），接触 72°C 高温表面立即锁存 `HOT_SURFACE_HAZARD` 并联动 CBF 安全护盾硬否决。
- **Sim-to-Real 硬件域随机化蒙特卡洛压力评测引擎**（`src/sim2real.js`、`tools/sim2real-bench.js`、`node tools/tactile.js sim2real`）：通过可复现种子在 4 类硬件扰动工况（理想基线、标定漂移±12%+噪声、50 ms 延迟+10% 丢包、综合硬件扰动风暴）下执行配对蒙特卡洛仿真，输出精确 Wilson 95% 置信区间、0–75 ms 延迟退化曲线、论文级 `--latex` 表格与零脚本 CSP `--html` SVG 评测报告（实测 80 组配对试验：开环 `0%` / 静态名义 `41.3%` → 自适应+CBF 护盾 **`100.0% [95.4, 100]`**；仅作软件预筛，不替代真机台架验证）。
- **主动触觉探索与环形高斯过程轮廓重建引擎**（`src/exploration.js`、`tools/explore-bench.js`、`demo.html` 预设「主动触觉探索」）：面向无视觉/全遮挡环境的 36 扇区环形周期核 GP 顺序贝叶斯更新与信息增益 Next-Best-Touch（NBV）触探规划；在 12 次触探预算内将 4 类隐藏物体平均轮廓重建 RMSE 从顺序扫描 `2.73 mm` / 随机触探 `1.59 mm` 降至 **`0.50 mm`**（不确定性收敛 `91.6%`），精准发现扁椭瓶 `90°/270°` 窄轴并避开带把手马克杯 `60°` 突出区，支持导出零脚本 CSP 极坐标 SVG 重建报告。
- **13 任务策略竞技场与一键可复现科研产物包导出器**（`tools/arena.js`、`tools/paper-bundle.js`、`node tools/tactile.js paper-bundle`）：竞技场扩展至 13 大闭环任务（覆盖湿滑、加水、屈曲、重力旋转、双臂交接、精密插装、未知摩擦、线缆随动、热防烫、GP-NBV、75 ms MPC、跨传感器老化 FSR 迁移与全周期防空中误放，形成 `0 → 15 → 31 → 100` 清晰梯度，与 13 门禁 1:1 对齐）；`paper-bundle` 一键输出 7 份零脚本 CSP SVG HTML 报告、合并版论文 `tables.tex` 与 SHA-256 校验 `manifest.json`。
- **全周期取放接触相态状态机与防空中误放安全互锁引擎**（`src/lifecycle.js`、`tools/lifecycle-bench.js`、`demo.html` 第 28 预设「全周期取放互锁」、`bridges/tactile_grip_core.h` `tgl_lifecycle_step`）：完整追踪 `APPROACH → UNILATERAL_CONTACT → TOUCHDOWN → LOAD_RAMP → LIFT_HOLD → PLACE_DESCENT → TABLE_CONTACT → UNLOAD_VERIFY → SAFE_RELEASE`（及 `FAULT_SAFE_HOLD`）十态接触生命周期；强硬执行**防空中误放安全不变量**（载荷切向力未卸载、驻留确认未满或传感器失效时 `can_release` 严禁为 `true`，故障时 fail-closed 返回 `recommended_N: null`）；在 4 类视觉深度偏差/侧向偏移/幻觉释放危险场景中将安全通过率从视觉开环 `0%` / 阈值反应式 `25%` 提升至 **`100%`**（0 空中掉落、0 压损、10 次误放拦截），支持 `--latex`、零脚本 CSP `--html` 矩阵报告与零堆 C99/C++17 边缘移植。
- **跨传感器物理域迁移与在线零漂/弹性体老化再标定引擎**（`src/transfer.js`、`tools/transfer-bench.js`、`demo.html` 预设「跨传感器迁移」、`bridges/tactile_grip_core.h` `tgl_project_canonical`）：采用精确 2D 面积重叠盒积分重映射（JS 与 C99/C++17 均保证法向力守恒误差 `< 1e-9 N`）与 `OnlineRecalibrator`（拒绝在受载接触时误归零、极端增益异常触发 `RECALIBRATION_FAULT` fail-closed）；在 4 类异构传感器（`16×24` 光学 / `4×4` uSkin / 老化漂移 `6×8` FSR / `+22%` 增益偏差 `3×3`）上将策略一致率从朴素迁移 `50%`（MAE `0.533 N`）提升至 **`100%`**（MAE **`0.000 N`**）。
- **短视界触觉预测世界模型与时延补偿 MPC 引擎**（`src/worldmodel.js`、`tools/worldmodel-bench.js`、`demo.html` 预设「预测世界模型」、`node tools/tactile.js worldmodel`）：零依赖滑动窗口加权回归 + 200 ms 衰减前瞻推演 + Smith Predictor 在途指令管线时延补偿，提前预测失稳时间（`TTS_ms`）与过压时间（`TTC_ms`），在滑移与尖点过压冲突时严格 fail-closed 输出 `HORIZON_INFEASIBLE`（`recommended_N: null`）。在 `75 ms` 执行时延 4 场景对照仿真中：开环 `0%` → 强反应式基线 `50%` → 预测式 MPC **`100%`**（平均提前 `+50 ms` 介入、0 掉落 0 过压，支持 `--latex`、零脚本 CSP `--html` SVG 报告与浏览器实时 200 ms 扇形推演画布）。
- **零依赖 C99/C++17 单头文件嵌入式边缘运行时（含 2–16 指多指灵巧手与世界模型 MPC）、嵌入式集成指南与实时 HTTP/SSE 压测器**（`bridges/tactile_grip_core.h`、`docs/C_EDGE_GUIDE.md`、`test/c-parity.test.js`、`tools/stream-bench.js`、`tools/eval-trials.js`）：纯栈分配、零 `malloc` 单头文件实现 `tgl_pad_features`、`tgl_pinch_step`、`tgl_multifinger_step`（支持 2–16 指对向灵巧手、逐指收紧限值、抗扭预算与 `uncertainty_N`）、`tgl_worldmodel_observe`（Smith Predictor 时延补偿与 200 ms 视界 MPC）与 `tgl_shield_filter`，经 `gcc -std=c99 -Wall -Wextra -Werror` 与 `g++ -std=c++17 -Werror` 零告警编译并与 JS 内核在 `pinch.json`、5 指 `dexterous.json`、120 帧 CBF 护盾及 75 ms 时延世界模型场景上保持高精度数值一致；`node tools/tactile.js stream-bench` 实测 7 触区实时工作台回环 SSE 帧率/抖动、`/status.json` 与 `/semantic.json` 亚毫秒响应及 `POST 405` 只读守卫；`node tools/tactile.js eval-trials` 按 `VALIDATION.md` 统计 `trials.csv` 的 Wilson 95% CI、提前量分布与最差极值（严格拒绝未填写的空 `examples/trials.csv`）。
- **全栈具身智能 VLA / LLM 触觉语义词元化器**（`src/semantic.js`）与**零依赖 15 工具只读 MCP JSON-RPC 2.0 服务端**（`bridges/mcp_tactile_server.py`）：确定性覆盖 28 引擎全模态离散词元（含 `<SHIELD:...>`、`<THERM:...>`、`<EXPLORE:...>`、`<PRED:...>`、`<XFER:...>` 与 `<PHASE:...>` / `<VETO:...>`）与中英接地摘要，通过 stdio MCP 暴露 `info` / `doctor` / `annotate` / `audit` / `arena` / `diff` / `stress` / `gym` / `shield` / `thermal` / `sim2real` / `explore` / `worldmodel` / `transfer` / `lifecycle` 共 15 个只读工具。
- **阵列坏点自检、8 任务策略竞技场、A/B 回放差异分析、纳秒级压测与全景展示页**（`src/health.js`、`tools/arena.js`、`tools/replay-diff.js`、`tools/stress.js`、`tools/showcase.js`）：坏点/热零漂自检（$>15\%$ fail-closed 降级）；`tactile.js arena` 覆盖 8 大闭环任务（`0 → 25 → 50 → 100`）；`tactile.js diff` 逐帧对比两份记录或不同参数配置的状态转移与提前介入量；`tactile.js stress` 实测全栈管线 `p99 < 0.25 ms`（持续 `> 13,000 Hz`）；`tactile.js showcase` 一键生成无脚本 SVG 全景架构展示页。

## 关键边界（未变）

- 本开发版仍为只读研究软件，不含执行器写入 API，未连接真机、真实传感器或 ROS 2 运行时。
- `next_N: null`、肌腱冲突提示与 3D 倾覆告警均不等于松手或零力指令；真机集成必须配备独立安全监督器与物理限位。
- 跨传感器指纹仅描述空间压力几何相似性，不构成物体材质或身份证明；初滑候选信号不等于独立位移真值。
