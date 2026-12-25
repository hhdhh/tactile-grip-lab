# Tactile Frame v1 与 taxels/1 · 数据与适配接口

[项目首页](../README.md) · [设计原理](DESIGN.md) · [台架验收](VALIDATION.md)

一个文件表示同一次标定、同一配置下的一个连续片段。UTF-8 JSON，无注释。所有物理数值为有限 JSON number，禁止用字符串、空值或零冒充缺失数据。记录源可以是仿真、采集板或录制的机器人日志，不绑定 ROS 或厂商 SDK。

## 1. 最小记录（可直接保存为 JSON 并导入）

```json
{
  "version": 1,
  "config": {
    "model": "pinch", "load_N": 2.943, "mu": 0.6, "factor": 1.4,
    "limit_N": 8, "limit_Pa": 120000, "rate_N_s": 2
  },
  "frames": [{
    "t_ms": 0, "phase": "free", "slip": false,
    "pads": [
      {"id":"L", "status":"ok", "pitch_mm":5, "p_Pa":[[40000,40000],[40000,40000]], "shear_N":[0,1.4715]},
      {"id":"R", "status":"ok", "pitch_mm":5, "p_Pa":[[40000,40000],[40000,40000]], "shear_N":[0,1.4715]}
    ]
  }]
}
```

每格 25 mm²，40 kPa × 25 mm² = 1 N；每面合计 4 N，压力中心 `[5,5]` mm。输出 `HOLD`，单侧需求 3.4335 N。此为算例，不是推荐硬件设定。

完整样本：[双指](../examples/pinch.json) · [三指](../examples/tripod.json) · [多触面只观察](../examples/observe.json)。示例是人工构造的独立测试读数，不是实物实验，也不要求相邻帧按建议运动。

## 2. 字段与方向

| 路径 | 语义与约束 |
|---|---|
| `version` / `frames` | 数字 1；1–5000 帧，网页和命令行文件最大 10 MiB。长记录按试次切分，首帧不产生增量 |
| `config.model` | `pinch` 必须依次 L、R；`tripod` 必须依次 T、I、M；`multifinger` 由 `config.fingers` 显式声明 2–16 个平行对向触面及分担比例（`side: "a" \| "b"`，两侧 `share` 之和须分别等于 1）；`observe` 可以是 1–16 个任意编号触面 |
| `config.limit_N` / `limit_Pa` | 每个触面独立检查、默认共用同一上限；解析域分别为 [0.01,100000] N、[1,10⁹] Pa。达到即否决。可选 contacts 只允许收紧限制 |
| `config.load_N` | 计划承担的向上合力，含自重和竖直加速度，范围 [0.01,100000] N；不是单侧力 |
| `config.mu` / `factor` | 静摩擦系数下界 [0.001,10]；预留系数 [1.01,10]。使用所有触面中可信的最小下界 |
| `config.rate_N_s` | 等效单侧参考的最大向上变化率 [0.001,10000] N/s；不等于硬件实际变化率 |
| `t_ms` | 非负单调采集时刻（毫秒），同一时钟域；不得重复或倒序，帧间隔不得超过 100 ms。不用可跳变的墙上时钟 |
| `phase` | `supported` 表示独立确认物体由外部支撑，允许有条件减力；`free` 表示无支撑。无法确认时应停止建议，不要借低剪切推定有支撑 |
| `slip` | 必填布尔值；外部检测器或演示注入的报警。没有可靠检测时只能按观察或离线假设使用，禁止把 false 解释成稳定认证 |
| `pads[].id` / `status` | 1–24 个 ASCII 字母、数字、短横线或下划线，同一帧不重复；只有 `ok` 可参与计算，饱和、丢样和失准不得写 ok |
| `pitch_mm` | 均匀正方形有效单元边长，范围 [0.001,1000] mm。必须已经处理填充率与覆盖面积，不可直接把有缝隙的中心距当敏感面积 |
| `p_Pa` | H×W 稠密数组，行列各 1–256；每格平均法向压强 [0,10⁹] Pa，压缩为正；原点在左上角，行向下，列向右 |
| `shear_N` | 整个触面**施加在物体上**的切向合力 `[沿局部水平切线, 沿世界竖直向上]`，每项在 ±10⁶ N 内。只适用于竖直指面。未知时置 null 或省略；不是切向压力，也不是三轴力中任意两轴 |

`observe` 仅要求 model 与两项 limit；不做握力分配，仍检查采集时间与上限。所有范围均为**解析约束**，不是人体、材料、传感器或驱动器安全工作域。程序只校验格式与有限条件，不能证明传感器已标定。

每指网格尺寸可以互不相同，但同一录制中指序、尺寸和边长不能改变。推荐另存校准编号、温度、测量不确定度、坐标变换、传感器型号、采样率和试次真值。不要依赖旧版对新增字段的处理；公开前检查原始文件，不要把序列号等私有字段附在导出帧中。

## 3. 数据源适配

1. 每个原始样本携带单调时间、序号、有效位和温度。按实际单位做去零、标定和串扰补偿。严重负值、坏点或满量程先报故障，不要先裁剪再谎报正常。
2. 触面位置按 `[列中心,行中心]` 计量，图像行向下不等于重力方向。驱动若返回作用在传感器上的力，则作用在物体上的世界力为 `−R_world←sensor F_sensor`。先确认厂商符号，避免重复取反。
3. 以竖直平行指面为例，将世界力投影到局部水平切向轴和世界 +Z。左右两侧向上剪切均为正，不应将其中一侧镜像成负。不能把手腕合力平分后冒充每指测量。
4. 时间对齐后生成一帧，检查各指时差与缺失率；超过设备实测预算立即撤销建议。若无法满足，应换掉演示超时和重采样假设，而非伪造时间戳。
5. 录制优先，先跑 `observe`，再用同一记录离线试算支持的几何。二维压力阵列以外的网格应保留逐格面积、法线、局部位姿并另建版本，不能把弯曲指面简单拉平求合力。

## 4. 在 Node.js 中消费新帧

以下片段可在项目根目录的 Node.js 环境执行。回放时以采集时刻代替当前时刻；实际分析新样本时，第二个参数必须是**同一单调时钟的当前值**，不能照抄采集时刻。

```js
const {Advisor} = require('./src/grip');
const {config, frames} = require('./examples/pinch.json');
const advisor = new Advisor(config);
for (const frame of frames) {
  const result = advisor.step(frame, frame.t_ms); // 仅用于离线回放
  console.log(frame.t_ms, result.state, result.next_N, result.reason);
}
```

- `features(pad)` 计算 `normal_N`、`peak_Pa`、`area_mm2`、`cop_mm`、`tangent_N`、`up_N`。`area_mm2` 使用 ≥1000 Pa 的格点；合力和中心使用所有单元。中心是 `[x,y]`，无载时为 null。
- `new Advisor(config)` 检查配置，不合法则抛错。`step(frame, now_ms)` 返回 `state`、`pads`、`next_N`，视情况包含 `reason`、`required_N` 和每指 `reserve_N`、`utilization`。`required_N` 是需求估计，即使存在也不表示允许执行。`next_N` 按输入指序排列；null 是**无建议**，绝非零力。
- `Lab.replay(record)` 重新建立实例，遇 FAULT 拒绝整个文件并指出零起始帧号。BLOCK 保留为可分析事件，不因模拟故障跳过后续帧。`tools/replay.js` 按帧输出 JSON Lines。
- 演示只做离线运算：等待新帧时 `step` 不会自动触发。现场需独立接收超时、卡值、失电、饱和和限位监督，不能依赖浏览器或 Node.js 定时器保证实时性。

## 5. 诊断对照表

| 原因 | 处理 |
|---|---|
| `TIME` / `GAP` | 检查时钟域、未来帧、帧龄 >100 ms、间隔超过 100 ms 或非递增；修复后开始新片段 |
| `ID` / `DUPLICATE_ID` / `PAD_ORDER` / `GEOMETRY` | 确认型号、左右映射、触面数量及网格版本 |
| `FORMAT` / `SENSOR` / `GRID` / `PRESSURE` / `SHEAR` | 查标定和输入健康状态，不用插值掩盖缺失的力或状态 |
| `NO_MODEL_OR_SHEAR` | 仍可显示法向图；补全可信剪切信号或维持观察模式 |
| `SLIP` / `LIMIT` / `CONTACT` | 外部报警、达到任一单面限值或预期触面法向力 <0.05 N；先处理风险 |
| `IMBALANCE` / `LOAD` | 最大等效力高于最小值的 1.1 倍；或 free 时存在向下的指力分量、竖直合力偏离计划载荷超过 10% |
| `CONTACT_FLOOR` | 有支撑回调的最终参考会使某触面低于演示接触门槛 0.05 N，拒绝给出减力建议 |
| `INFEASIBLE` / `CONE` | 单侧需求或按固定形状线性外推的峰值达到限制；或某触面保守余量非正。不是目测到滑动 |

## 6. 图像与机器学习

`node tools/image.js examples/pinch.json 0 L left.png` 写入新的 16 位灰度 PNG，左上为 `[0,0]`，每像素 10 Pa；命令行打印 `id`、时间、格距和比例。不要用浏览器截图、JPEG 或默认 8 位读图代替数值数据。图像不含触面法线、剪切力或标定系数，原始记录才是数据源。

后续可按 `[时间,触面,通道,行,列]` 构造时序样本。通道优先使用物理量和有效掩码；若只有整指剪切力，则作为独立向量输入，不复制成虚构的像素剪切场。不同手型按触面配准，缺失位置显式掩码。用物体、表面和试次隔离训练与测试，模型低置信或分布外输入退回保守监督。

## 7. v0.2 输入适配器：从已有采集脚本接入

原版 `version: 1` 记录可以继续读取，不用把嵌套阵列摊平。若 SDK 已输出一维读数，改用 `format: "taxels/1"` 替代顶层 version，额外给出 `layout`。两种标记不可混用。参考[完整 JSON](../examples/mixed.json) 和[同一试次的 JSONL](../examples/mixed.jsonl)。

每个 layout 条目包含 `id, rows, cols, pitch_mm, unit`。各帧按相同顺序提供 `pads`，每个元素包含 `id, status, values` 和可选的 `t_ms, shear_N, twist_Nmm`。`values` 是行优先数组，长度严格等于 `rows × cols`。`flip_x` 反转列，`flip_y` 反转行，两者默认 false；可选 `rotate_deg` 取值 `0`、`90`、`180`、`270`（默认 `0`，顺时针旋转），在镜像后重排法向网格（`90`/`270` 时输出维度为 `cols × rows`）；剪切方向在上游转换。所有测量单位在同一次采集内固定。

| unit | values 的含义 | 换成 Pa |
|---|---|---|
| `Pa` | 单格平均压强 | 不变 |
| `kPa` | 单格平均压强 | 乘 1000 |
| `N` | **单格**法向力 | 乘 10⁶ 再除以 `pitch_mm²` |
| `counts` | 非负整型采集计数 | `(value − zero) × Pa_per_count` |

`counts` 必须有正整数 `full_scale`，并在以下两种标定方式中二选一（不可混用）：
- **线性标定**：提供 `zero` 和正值 `Pa_per_count`（可为标量或长度等于 `rows × cols` 的逐格数组；索引按镜像/旋转前的原始排列），转换公式为 `(value − zero) × Pa_per_count`。
- **分段线性标定表（`lut`）**：提供共享节点表 `[[count₀, Pa₀], [count₁, Pa₁], ...]` 或长度为 `rows × cols` 的逐格节点表数组。节点数至少 2 个（上限 256），原始计数严格递增且 `< full_scale`，对应压强单调非减且在 `[0, 10⁹]` Pa 内。

负残差或低于首节点报 `BELOW_ZERO`，高于末节点但未达满量程报 `OUT_OF_RANGE`（禁止静默外推），达到满量程报 `SATURATED`，均中止记录，不做静默截断。低于基线的噪声、迟滞和蠕变必须先在适配端处理，不能把未标定计数直接作为 Pa。可用 `node tools/doctor.js <记录文件>` 对采集文件的噪声底、疑似卡死格点、接近满量程帧、触面时差与受力模型就绪状态做离线只读诊断。

### 调用接口

```js
const Lab = require('./src/lab');
const fs = require('node:fs');
const sample = Lab.parse(fs.readFileSync('examples/mixed.jsonl', 'utf8'));
const { recording, results } = Lab.open(sample);
console.log(recording.frames[0].pads[0].p_Pa, results.at(-1).reason);
const session = new Lab.Session(sample);
for (const packet of sample.frames) {
  const { frame, result } = session.push(packet, packet.t_ms); // 离线时间
  console.log(frame.t_ms, result.state, result.critical_pad);
}
```

- `open` 返回标准化 v1 记录与结果；`replay` 只返回结果。`Session` 每个连续片段只建一次，不能每帧重建。解码异常或 FAULT 抛错并锁存，修复后新建会话。`BLOCK` 是有效记录中的事件，并非数据格式错误。
- `node tools/stream.js < examples/mixed.jsonl`：首行写配置和格式声明，不带 frames。后续每行一个帧对象，不含空行。每行限 10 MiB，输出逐行 JSON；出错打印行号、非零退出，先前成功行仍然有效。`python3 examples/emit.py | node tools/stream.js` 演示用独立进程接入。
- 文件回放以 `t_ms` 作为分析时刻，不证明实际时延。流输入允许逐帧 `now_ms`，若不提供则同回放。对新数据务必使用同一时钟的当前值；当前值不得倒退。没有下一帧时该程序不会自动报警，不能代替设备看门狗。
- `config.max_skew_ms` 在 0–100 范围内。开启后所有触面都要填 `t_ms`，处于 `[帧时间 − 允许时差, 帧时间]`，每面独立严格递增，接收时帧龄不超过 100 ms；也不能只提供时间戳而省略时差约束。未启用时输入端负责保证同步。
- 浏览器和文件工具整份输入限 10 MiB、5000 帧。导出合成片段保留起始 320 帧，导入后再导出片段则保留标准化记录。单帧丢失运动历史，不能复原风险锁存；漂移锁存时禁用单帧按钮。请保留原始文件、时间和标定表。自定义元数据可能出现在导出中，对外提供前单独审查。

## 7.1 v0.3 实时只读传输

`node tools/live.js` 是本机实验工具，不是控制网关。默认监听 `127.0.0.1`，只接受 `GET`，校验 `Host`、同源 `Origin` 和浏览器 `Sec-Fetch-Site`。服务只暴露以下路径：

| 路径 | 返回 | 规则 |
|---|---|---|
| `/` | `web/live.html` | 实时只读工作台 |
| `/live.js`、`/live.css` | 工作台静态资源 | 同源、无缓存、CSP 限制脚本和连接来源 |
| `/events` | `text/event-stream` | SSE 快照，最多 12 个客户端，不提供写入消息 |
| `/status.json` | 当前状态 JSON | 与 SSE 快照字段相同 |
| `/recording.json` | 当前录制 JSON | 没有录制时返回 404 |
| `/previous.json` | 上一个录制片段 | 没有上一片段时返回 404 |
| `/events.json` | 风险事件 JSON | 只读事件和风险锁存信息 |
| `/offline` | 既有 `demo.html` | 保持离线页面，不连接实时服务 |

状态快照至少包含 `session`、`source`、`fixture`、`clock`、`health`、`reason`、`seq`、`count`、`hz`、`lost`、`age_ms`、`timeout_ms`、`frame`、`result`、`events`、`recorded`、`first_frame_no`、`continuation`、`previous`、`previous_range` 和 `risk`。服务额外提供 `instance`、`sent_ms`、`scenario` 与 `skipped_writes`。`sent_ms` 是服务本机墙上时间，只用于浏览器判断传输延迟，不能替代传感器的 `t_ms`。

### 事件帧号与录制定位约定

- `events[]` 中每条事件的 `frame_no` 统一为**会话内从 1 起的有效帧号**；会话刚开始尚未接收有效帧时（如 `START/HEADER`、`NO_SAMPLE` 或首帧即 `FAULT`），`frame_no` 为 `0` 且 `t_ms` 为 `null`。
- `GAP/MISSING_SEQUENCE` 事件指向**发现缺口的那一帧**（例如连续帧 `seq=4`、`seq=7` 时，第 2 帧同时产生 `frame_no: 2`、`t_ms` 为第 2 帧采集时刻，并附带 `seq: 7` 与 `missing: 2`）。若同一帧同时触发 `BLOCK`，两者共享相同的 `frame_no` 与 `t_ms`。
- 分段旋转时，`SEGMENT/HISTORY_BOUNDARY` 指向新续段的首帧，且新片段的 `capture.first_frame_no` 记录该片段 `frames[0]` 对应的会话内帧号（首段为 `1`，续段为旋转后的起始帧号）。
- 使用 `locateEvent(recording, event)`（或实时页事件列表）将事件定位到录制片段时，必须同时满足：`event.frame_no >= 1`、`event.session === recording.capture.session`、`event.frame_no` 落在 `[first_frame_no, first_frame_no + frames.length - 1]` 范围内，且对应的 `t_ms`（及存在时的 `seq`）一致。不同会话、尚无帧或已转入上一段的事件均明确标记为**当前录制不可定位**，严禁把旧会话或上一段的事件误指到新会话的同名帧号。

`health` 的主要状态是 `WAIT`、`LIVE`、`STALE`、`FAULT`、`EOF` 和 `DISCONNECTED`。`LIVE` 只由新的有效触觉帧产生。单独的 `{\"heartbeat\":true}` 可用于保持管道可观察，但不能更新帧龄、计数或建议租约。单调时钟下超过 100 ms 没有新帧进入 `STALE`。断流由浏览器连接状态单独判断，超过约 1.6 s 没有服务快照进入 `DISCONNECTED`。

`clock: \"monotonic\"` 仅用于同一主机上由接收进程维护的帧龄。`clock: \"replay\"` 表示使用采集时间回放，只允许历史查看。`clock: \"unknown\"` 表示没有可信时间映射，保持 `observe`，不输出下一步力值。

一个录制的形状如下：

```json
{
  "version": 1,
  "config": {"model": "observe", "limit_N": 8, "limit_Pa": 120000},
  "frames": [],
  "capture": {
    "source": "stdin", "session": 1, "first_frame_no": 1, "fixture": null,
    "clock": "monotonic", "continuation": false,
    "received_ms": [], "health": "LIVE", "reason": null,
    "motion_event": null
  }
}
```

`continuation: true` 表示当前片段是因帧数或字节上限旋转后的后缀。该片段的 `config.model` 会被降为 `observe`，回放只能用于查看。公开导出只保留标准化帧和公共配置，不带输入行中的私有注释或自定义元数据。风险事件跨传输断开和重连继续锁存，新的生产者会话不能自动清除它。

## 8. 可选反馈扩展

**兼容方向：** 新程序接受旧样例；不要让旧版处理依赖新字段的记录，它可能忽略保护条件。新项都不把建议转成电机命令。

| 选项 | 作用 |
|---|---|
| `frame.load_N` | 按帧给出的真实或计划载荷，覆盖 `config.load_N`，不是从压力反推。动态模式必须每帧提供，禁止中途切换。范围同静态载荷 |
| `config.fingers` | 仅 `multifinger`。2–16 个 `{id, side, share}` 对象（`side` 为 `"a"` 或 `"b"`，`share ∈ [10⁻⁴, 1]`），两侧至少各 1 个触面且各自 `share` 之和为 1（容差 `10⁻⁶`）。只适用于平行对向竖直指面，不是一般三维力矩求解器 |
| `config.contacts` | 仅 `pinch` / `tripod` / `multifinger`。必须列齐对应 ID；单面可填空对象，或提供比全局更保守的 `mu, limit_N, limit_Pa`。未知子键和放宽限制均拒绝 |
| `config.uncertainty_N` | 单一非负绝对误差 e，默认 0，同时预算到法向与切向合力；未包括时间、摩擦估计、压强和扭矩误差 |
| `pads[].twist_Nmm` | 带符号的绕触面法线扭矩，单位 N·mm。与 `contacts[id].torsion_radius_mm` 成对提供，后者须是标定得到的有效抗扭半径，不是几何外径。缺其一时 OBSERVE；两者都省略为基础模型 |
| `config.motion_guard` | 可选对象，例如 `{"speed_mm_s":10,"utilization":0.8,"dwell_ms":75}`。仅示范门槛，不具有跨设备意义 |

令 `B = abs(twist_Nmm) / torsion_radius_mm`，无扭转扩展时 B 为 0。采用线性共享摩擦预算的启发式近似，不是完整极限曲面求解。每指保守容量 `C = μᵢ (Nᵢ − e)`，等效负载 `D = ‖Tᵢ‖ + B + e`。输出 `reserve_N = C − D`、`utilization = D/C`。`critical_pad` 返回最小余量的第一个触面，未计算时省略。

分担权重 `b` 见[方案](DESIGN.md)。每指需求 `demand_N = S (max(L bᵢ/2, ‖Tᵢ‖) + B + e)/μᵢ + e`。取 `max(demand_N/bᵢ)` 为单侧目标。实测力与目标均留 e 的上限空间；某指无法承担对应份额时整组否决。局部峰压用固定形状外推，只能否决不能认证。只在独立确认有支撑（`supported`）时允许回调。

**运动风险：** 在相同支撑状态下，按触面采集时刻（若无则按帧时刻）计算压力中心速度。至少两个连续位移段、相邻方向点积为正、各段两端利用率均达阈值、速度达标且累计时间足够，才触发 `MOTION_RISK`。记录首个 `motion_event` 中的指位、触发时刻、速度、持续时间和利用率。本会话后续不给下一步力值，即使当前速度已经下降。断续、反向、无接触或无剪切会中断计时，不会解除已有锁存。退出本次采集重新核验后再开新会话。外部 `slip` 仍独立优先；未触发并不能排除真实初滑。

## 9. 印迹特征与样本库

- `edge_fraction` 为最外一圈格点的力占比，角点只计一次；两行或两列的阵列没有内圈，该量无法区分边缘。`effective_mm2 = d²(Σp)²/Σp²` 是集中程度的等效面积，与 ≥1 kPa 的 `area_mm2` 不同。
- `footprint`：没有达阈值的格点为 `none`；等效格数小于 2 为 `spot`；其余按压力加权协方差估计长短轴比，达到 2.5 为 `band`，否则为 `patch`。每轴含单元内方差 1/12，单位为格距平方。它只能描述接触斑，不会直接识别物体。
- `new Lab.Library()` 提供 `learn(label, frame)` 和 `match(frame)`，使用标准化帧。逐面按总压力归一化，取与样本的一半 L1 距离，再取各面最大值。最近距离 >0.20 或第二近与最近差 <0.05 时拒识。距离不是置信概率，不对平移、旋转、衬垫变化做补偿。每面至少 0.05 N 且有活跃格点，布局必须相同。最多 12 个标签；同名覆盖；不持久化、不参与控制。