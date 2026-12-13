"""Synthetic pressure-only producer. Try: python3 examples/emit.py | node tools/stream.js"""
import json


def emit(record):
    print(json.dumps(record, allow_nan=False, separators=(",", ":")), flush=True)


def samples():
    # Replace only this generator with calibrated, row-major packets from an SDK.
    # Times below are virtual. Live producers also supply now_ms from the same clock.
    for i, pressure in enumerate((0, 10, 20, 30, 20, 10, 0)):
        yield i * 25, [0, pressure, 0, 0, pressure, 0], "ok"


if __name__ == "__main__":
    emit({"format": "taxels/1",
          "config": {"model": "observe", "limit_N": 8, "limit_Pa": 120000},
          "layout": [{"id": "pad", "rows": 2, "cols": 3, "pitch_mm": 5, "unit": "kPa"}]})
    for t, values, health in samples():
        emit({"t_ms": t, "phase": "supported", "slip": False,
              "pads": [{"id": "pad", "values": values, "status": health, "shear_N": None}]})
