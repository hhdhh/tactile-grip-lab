# Tactile Grip Lab · 通用机器人触觉感知与反馈框架

**简体中文** · [English](README.en.md)　|　[全景架构](docs/ARCHITECTURE.md) · [技术方案](docs/DESIGN.md) · [扩展开发指南](docs/EXTENDING.md) · [具身 RL / VLA 指南](docs/RL_VLA_GUIDE.md) · [C/C++ 嵌入式边缘指南](docs/C_EDGE_GUIDE.md) · [旧版 PDF（v0.2.0）](docs/Tactile-Grip-Lab.pdf) · [数据接口](docs/PROTOCOL.md) · [试验与验收](docs/VALIDATION.md) · [v0.3.0 更新说明](docs/RELEASE_NOTES-v0.3.0.md) · [MIT](LICENSE)

机械手夹住一只玻璃杯。往杯里倒水，杯子变重了，指腹上的压力图却可能几乎不变。这时该加力吗？如果夹爪只压在杯沿的一小块区域，还能继续夹紧吗？

**Tactile Grip Lab** 把夹爪和灵巧手的触觉数据、可视化工具与抓握控制算法放在同一个开源框架里。开发者只需把标定后的传感器读数转换成统一的触觉帧，就可以复用热力图、回放工具和分析代码，不必为每种硬件重写一套界面。

我们的目标是让机器人不仅能看见物体，还能通过接触判断：**抓的是什么？抓得怎么样？应该用多大的力？** 现在可以用已标记的样本比对接触印迹，查看逐指受力和压力中心变化，再根据测得的切向载荷评估夹力。相似印迹不等于同一种物体。

![双指夹杯实验：左右触觉压力、受力方向、摩擦余量和力度建议](docs/assets/preview.png)

> **基于 v0.3.0 持续研发（研究原型）。** 已具备本机只读实时工作台、JSONL 数据源、断流与过期保护、录制回放和可选 ROS 2 输入转换。仍是研究软件，未经真机验证，不提供玻璃容器的安全夹力，不能直接驱动执行器。

## 先试这两个实验

双击 [demo.html](demo.html)，不需要联网或安装依赖。点「杯中加水」，勾选虚拟反馈：载荷在三秒内增加 1.5 N，观察单侧夹力如何跟上需求。再点「接触漂移」：左指压力中心持续移动，且摩擦利用率较高。实验台暂停建议，记录触发时间和速度，不将漂移冒充已经滑落。

## 一分钟体验实时工作台

在项目根目录执行下面这一条命令，启动只绑定 `127.0.0.1` 的本地只读服务。

```sh
node tools/live.js --scenario tour
```

打开 `http://127.0.0.1:8765/`。页面会显示实时压力热图、逐触面特征、建议租约和风险事件。合成源只用于软件验证，按 `Ctrl-C` 停止服务。也可以使用 `pour`、`pressure`、`drift`、`fault`、`dexterous`（五指灵巧手）或 `inspire`（因时 RH56 风格 7 触区灵巧手）场景。

要接入自己的 JSONL 管道，可执行 `node tools/live.js --stdin`，再把带有协议头和触觉帧的 JSON Lines 写入标准输入。文件回放使用 `node tools/live.js --file examples/mixed.jsonl`。服务同时提供 `/offline`（离线 28 预设实验台）、`/showcase`（零脚本 SVG 全景架构展示页）与 `/semantic.json`（仅在 `LIVE` 期间返回接地 VLA 语义词元的只读 `GET` 接口，断流或过期即返回 `404`）。

浏览器只在收到新鲜的单调时钟帧、服务状态为 `LIVE` 且模型输出 `HOLD`、`TRIM` 或 `RAISE` 时显示建议。心跳不能续租，超过 100 ms 没有新采样会进入 `STALE`，服务断开会进入 `DISCONNECTED`，建议变为 `—`，最后一帧只作为历史数据保留。漂移风险会锁存，需结束本次会话后重新核验。

点击「导出片段」再导入，选「首个拦截」就能回到风险发生的那一帧。还可以暂停后在「接触印迹比对」记录样本，再切换预设看结果。布局不一致、样本过远或结果相近时返回未知。

![逐指受力和接触印迹比对](docs/assets/diagnostics.png)

[七个同类项目的设计取舍](docs/COMPARISON.md) · [混合传感器示例](examples/mixed.json) · [逐帧输入](examples/mixed.jsonl) · [Python 数据源](examples/emit.py)

## 从自己的传感器开始

| 你手上有 | 可以直接做什么 | 从这里开始 |
|---|---|---|
| 还没有硬件 | 在浏览器里改变杯重、摩擦条件和接触面积，观察反馈 | [离线实验台](demo.html) |
| 一维数组或原始计数 | 指定行列、单位和标定参数，转换成统一压力帧 | [适配器](src/input.js) · [接口规范](docs/PROTOCOL.md) |
| 已标定的法向压力矩阵 | 看固定色标热力图，计算法向力、有效面积与压力中心 | [多触面记录](examples/observe.json) |
| 每指切向合力、载荷和摩擦下界 | 在支持的几何下估算每指余量，检查何时补力、保持或停止建议 | [双指](examples/pinch.json) · [三指](examples/tripod.json) · [五指灵巧手](examples/dexterous.json) |
| 想验证自己的算法 | 用同一段记录逐帧比较结果，或导出带压力刻度的 16 位图像 | [接口规范](docs/PROTOCOL.md) · [试验记录表](examples/trials.csv) |

**通用的是接口，不是同一套夹力参数。** 每个触面独立保留网格、格距、单位与传感器状态。未知的切向力用 `null` 表示，系统只显示接触信息，不把缺失值当作零。

## 一分钟体验：同样的压力图，为什么抓得不一样？

下载仓库并解压，双击根目录的 [demo.html](demo.html)。不需要服务器、网络或安装依赖。GitHub 的文件预览不会执行网页，请在本地浏览器打开。

1. **双指夹杯 → 摩擦下降**：每侧仍是 4 N，颜色几乎不变；摩擦余量却从约 0.93 N 下降到 0.13 N。拖动质量和摩擦系数，观察哪一个先达到边界。
2. **勾选「将建议反馈给虚拟夹爪」**：在摩擦下降预设中，虚拟夹爪从 4 N 逐步补到约 5.15 N，随后进入保持。反馈是计算实验，不是物理仿真。
3. **切换「局部过压」**：同样的力集中在更小的面积，系统不再建议继续夹紧。点按任一格可以看到 kPa 和 mN。
4. **切换「三指对握」或「仅法向压力」**：前者按拇指与另两指的对抗关系分担力，后者保留热力图但不假装知道防滑余量。
5. **导入或导出**：从 [examples](examples/) 载入 JSON 或 JSONL，拖动帧滑块；单帧只含当前输入。合成片段最多保存实验开始后的前 320 帧。

## 原理与边界

一片平面触垫的总法向力是各格压力乘以有效面积再相加。夹爪对物体的力与物体对夹爪的力方向相反。物体静止悬空、指面竖直、没有其他支撑时，向上摩擦分量之和等于重量；它不等于摩擦能力上限。

$$N_i=\sum_j p_{ij}A_{ij}, \qquad R_i=\mu_{\mathrm{low}}N_i-\lVert T_i\rVert_2$$

这是基础模型。`Rᵢ` 是第 i 个接触的保守摩擦余量。可选的逐指摩擦下界、测量误差及抗扭预算会改变结果，详见[扩展协议](docs/PROTOCOL.md)。正值不能排除局部滑动、转动或破损。只有法向压力时，不从颜色推断剪切；目标求解失败或报警时，不输出夹紧或松手命令。

| 模式 | 输入 | 能力边界 |
|---|---|---|
| `observe` | 1–16 个独立矩形触面 | 任意指序的固定映射，显示压力、面积、合力、压力中心；不做力度分配 |
| `pinch` | 左、右指面 + 对应剪切合力 | 竖直对称平行夹爪的单侧目标与限速建议 |
| `tripod` | 拇指、食指、中指 + 对应剪切合力 | 仅拇指对两指、平行指面、指定分担比例的近似模型 |
| `multifinger` | `config.fingers` 声明的 2–16 个平行对向触面 + 剪切合力 | 两侧分担比例之和均为 1 的平行对向多指近似模型（如五指对握）；不含一般三维非平行力矩求解 |

![从标定到显示、数值图像和力度建议的数据通路](docs/assets/flow.svg)

不包含通用五指力矩优化器、自动测摩擦、真实初滑检测、材料破坏模型或硬件驱动。完整的标定方法、多指优化问题、保护策略和扩展路线见[设计文档](docs/DESIGN.md)。

## 运行参考实现

在项目根目录用 Node.js 24，无第三方包，离线页面、实时工作台和命令行共用同一个估计器。

```sh
node --test
node tools/replay.js examples/pinch.json
node tools/image.js examples/pinch.json 0 L left.png
node tools/build.js --check
node tools/stream.js < examples/mixed.jsonl
node tools/synthetic.js
node tools/synthetic.js pressure --frames 5
python3 examples/emit.py | node tools/stream.js
python3 examples/live.py --frames 7 | node tools/stream.js
python3 bridges/ros2_input.py --convert-stdin < examples/mixed.jsonl
node tools/doctor.js examples/dexterous.json
node tools/benchmark.js
node tools/report.js --out /tmp/tactile-report.html --force
node tools/export-dataset.js examples/dexterous.json --out-dir /tmp/tactile-ds --force
node tools/annotate.js examples/dexterous.json --html /tmp/tactile-timeline.html --force
node tools/tactile.js info
node tools/tactile.js audit
node tools/tactile.js release-check
node tools/tactile.js arena
node tools/tactile.js shield
node tools/tactile.js thermal
node tools/tactile.js sim2real
node tools/tactile.js explore
node tools/tactile.js worldmodel
node tools/tactile.js transfer
node tools/tactile.js diff --input examples/pinch.json --mu-a 0.65 --mu-b 0.28
node tools/tactile.js stress
node tools/tactile.js stream-bench
node tools/tactile.js showcase --out /tmp/tactile-showcase.html --force
node tools/tactile.js paper-bundle --out-dir /tmp/tactile-paper-bundle --force
node tools/tactile.js transfer
node tools/tactile.js lifecycle
node tools/tactile.js eval-trials examples/trials-synthetic-demo.csv
node tools/scaffold.js sensor --name my_skin --out /tmp/my_skin --force
python3 bridges/hand_adapter.py --hand inspire --frames 5 | node tools/stream.js
python3 bridges/protocol_codecs.py --demo inspire-modbus --frames 5 | node tools/stream.js
python3 bridges/protocol_codecs.py --demo xela-can --frames 5 | node tools/stream.js
python3 bridges/sim_bridge.py --sim-demo paper-cup --frames 10 | node tools/stream.js
python3 bridges/tactile_gym_env.py --demo
python3 bridges/tactile_train.py --env all --iters 22
python3 bridges/sdk_adapter.py --profile uskin --frames 5 | node tools/stream.js
node tools/verify-browser.js
node tools/package.js --check
node tools/package.js --out ../tactile-grip-lab-dev.zip
```

如果使用 Python，可运行 `python3 examples/emit.py | node tools/stream.js`，把示例中的 `samples()` 换成自己的已标定数据源。流接口逐行处理，不打开串口或网络端口。

`node tools/package.js --check` 校验 168 个打包清单文件，`node tools/package.js --out <新路径.zip>` 创建不含 `.git` 的本地 ZIP（切勿覆盖已发布版本的旧包）。打包脚本只负责本地归档，不会发布任何内容。

回放逐帧输出 JSON Lines。`pinch.json` 样本依次为 `RAISE → RAISE → HOLD → BLOCK`。图像命令导出第 0 帧左指的 **16 位灰度 PNG**，每个码值代表 10 Pa，不是网页截图；为保护已有文件，输出路径必须不存在。

| 目录 | 作用 |
|---|---|
| [src/grip.js](src/grip.js) | 网格积分、压力中心、模型约束、异常拦截、力度建议 |
| [src/lab.js](src/lab.js) · [src/input.js](src/input.js) | 输入适配、会话、合成信号、印迹样本库和离线回放 |
| [web](web/) · [tools](tools/) | 离线与实时界面源码、打包、回放和数值图像 |
| [examples](examples/) · [bridges](bridges/) · [test](test/) | 可导入记录、数据源、只读桥接和自动化测试 |
| [docs](docs/) | 方案、接口、试验设计和插图 |

修改 `src` 或 `web` 后运行 `node tools/build.js` 重新生成 `demo.html`，然后运行测试。欢迎按[贡献指南](CONTRIBUTING.md)补充脱敏数据、适配器或失败案例。
