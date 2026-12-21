"""Pressure-only laboratory fixture. No hardware I/O; Python standard library."""
import argparse
import json
import math
import time


def send(record):
    print(json.dumps(record, allow_nan=False, separators=(",", ":")), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--frames", type=int, help="stop after N samples (default: run continuously)")
    parser.add_argument("--hz", type=int, default=40)
    args = parser.parse_args()
    if not 12 <= args.hz <= 200 or (args.frames is not None and args.frames < 1):
        parser.error("use 12..200 Hz and a positive frame count")
    rows, cols = 12, 18
    send({"format": "taxels/1", "clock": "monotonic", "fixture": "synthetic",
          "config": {"model": "observe", "limit_Pa": 120000, "limit_N": 12},
          "layout": [{"id": "palm", "rows": rows, "cols": cols, "pitch_mm": 1.5, "unit": "kPa"}]})
    seq = 0
    while args.frames is None or seq < args.frames:
        begin = time.monotonic_ns() / 1e6
        # Replace the synthetic grid with a synchronized, calibrated SDK sample.
        x = 8.5 + 4 * math.sin(seq / args.hz)
        values = [round(58 * math.exp(-((c-x)**2/8 + (r-5.5)**2/11)), 3)
                  for r in range(rows) for c in range(cols)]
        send({"t_ms": begin, "seq": seq, "phase": "supported", "slip": False,
              "pads": [{"id": "palm", "values": values, "status": "ok", "shear_N": None}]})
        seq += 1
        elapsed = (time.monotonic_ns() / 1e6 - begin) / 1000
        time.sleep(max(0, 1 / args.hz - elapsed))


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, BrokenPipeError):
        pass
