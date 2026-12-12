# Tactile Grip Lab · A framework for robotic tactile perception and feedback

[简体中文](README.md) · **English**　|　[Design](docs/DESIGN.md) · [PDF](docs/Tactile-Grip-Lab.pdf) · [Frame specification](docs/PROTOCOL.md) · [Validation](docs/VALIDATION.md) · [MIT](LICENSE)

A gripper holds a glass while someone pours water into it. The glass gets heavier, but the pressure maps on the fingertips may barely change. Should the gripper squeeze harder? What if one finger is already pressing on a narrow patch near the rim?

**Tactile Grip Lab** brings tactile data, visualization and grasp control algorithms together in an open framework for parallel grippers and dexterous hands. Map calibrated sensor readings to a common frame format once, then reuse the same pressure maps, replay tools and analysis code across devices.

Our goal is to help robots use touch alongside vision to answer three questions: **What am I holding? How secure is my grasp? How much force should I apply?** This prototype explores the last two. Recognizing objects by touch is a research direction, not a current feature.

![Interactive pressure maps, a free-body diagram of the glass and grip-force advice](docs/assets/preview.png)

> **v0.1.0 · Offline research prototype.** The viewer uses synthetic signals or local recordings. The feedback loop drives a virtual gripper only. The examples have not been validated on hardware and do not establish safe forces for glassware.

## Choose a starting point

| What you have | What you can do | Example |
|---|---|---|
| No hardware yet | Vary mass, friction and contact area in the browser | [Standalone viewer](demo.html) |
| Calibrated normal pressure arrays | Inspect fixed-scale maps, normal force, contact area and center of pressure | [Multiple pads](examples/observe.json) |
| Per-pad shear, expected load and a friction lower bound | Inspect friction reserves and force advice for supported geometries | [Pinch](examples/pinch.json) · [Tripod](examples/tripod.json) |
| A new algorithm to evaluate | Replay the same input frame by frame or export numerical pressure images | [Frame format](docs/PROTOCOL.md) · [Trial log](examples/trials.csv) |

The frame format is portable; force settings are device-specific. Each pad has its own grid, pitch and health status. Missing shear is `null`, never an invented zero.

## Try it in a minute

Download and extract the repository. Open [demo.html](demo.html) locally in a modern browser. GitHub previews the source rather than running it. No server, packages or robot connection are required. The interface and technical notes are in Chinese.

1. Switch from **双指夹杯** (pinch) to **摩擦下降** (reduced friction). The normal force stays at 4 N per side, but the estimated reserve per side falls from about 0.93 N to 0.13 N.
2. Check **将建议反馈给虚拟夹爪** to feed the advice back to the virtual gripper. In the reduced-friction preset, the force rises to about 5.15 N per side and holds.
3. Select **局部过压** (concentrated pressure). A smaller contact area at the same force triggers a veto. Select a cell to inspect its pressure and normal force.
4. Compare **三指对握** (three fingers) with **仅法向压力** (normal only). The remaining presets show **有支撑减力** (unloading with external support) and **滑移报警** (an injected slip alarm).
5. Use **导入 JSON** to replay a sample recording, or **导出当前帧** to save one frame for analysis.

## Run the reference tools

With Node.js 24, from the repository root:

```sh
node --test
node tools/replay.js examples/pinch.json
node tools/image.js examples/pinch.json 0 L left.png
node tools/build.js --check
```

The CLI emits one JSON object per frame. The image is a numerical 16-bit grayscale PNG, **10 Pa per code**, row zero at the top. Load it without converting to 8-bit. The JSON file retains pitch, time, shear and full precision. Rebuild the standalone viewer after source changes with `node tools/build.js`.

## What it estimates

For a planar pad with square cells, normal force is the integral of pressure over area. The conservative friction reserve per contact is `mu_low * normal_N - norm(shear_N)`. Actual static friction is not generally equal to its limit. A positive reserve does not prove that the object is stationary, will not rotate or will not break.

- `observe`: 1–16 pads, including normal-only arrays. No grasp decision.
- `pinch`: vertical parallel surfaces, opposing L/R pads.
- `tripod`: thumb opposite two symmetric pads T/I/M, reference proportions 1:0.5:0.5. Not a general multifinger solver.

For `pinch` and `tripod`, shear is measured **per pad on the object** in newtons, horizontal tangent first and world-up second. Unknown shear is `null`, not a guessed zero. The slip flag is external, not a learned detector. Use an independent calibration and conservative friction bound. See [examples](examples/) for working inputs.

**Research software only.** No real hardware tests, slip classifier, glass strength limits or actuator interface are included. `BLOCK`, `FAULT` and `OBSERVE` produce no next-force advice; null never means release. A real device needs independent safeguards and validation. Do not start physical trials with fragile objects.
