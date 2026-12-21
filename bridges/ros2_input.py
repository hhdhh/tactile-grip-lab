#!/usr/bin/env python3
"""One-way ROS 2 std_msgs/String -> Tactile Grip Lab JSONL tap.

No ROS dependencies are needed for --convert-stdin. Never infer a live clock
mapping from a remote timestamp; all bridge output is observation only.
"""
import argparse
import json
import math
import sys


class Converter:
    def __init__(self):
        self.ready = False
        self.count = 0

    def emit(self, text):
        if len(text.encode()) > 1024 * 1024:
            raise ValueError("message too large")
        row = json.loads(text)
        if not isinstance(row, dict) or 'frames' in row:
            raise ValueError('one JSON header or sample per message required')
        if 'config' in row:
            if (row.get('version') == 1) == (row.get('format') == 'taxels/1'):
                raise ValueError('unsupported header')
            cfg = row['config']
            if not isinstance(cfg, dict) or 'pads' in row:
                raise ValueError('invalid config')
            keys = ('limit_N', 'limit_Pa', 'max_skew_ms', 'uncertainty_N')
            row['config'] = {k: cfg[k] for k in keys if k in cfg}
            row['config']['model'] = 'observe'
            row['clock'] = 'unknown'
            row['fixture'] = 'ros2'
            self.ready = True
            self.count = 0
        elif self.ready and row == {'heartbeat': True}:
            pass
        else:
            if not self.ready or not isinstance(row.get('pads'), list) or not row['pads']:
                raise ValueError('expected initial header followed by pressure frames')
            t = row.get('t_ms')
            if type(t) not in (float, int) or not math.isfinite(t) or t < 0:
                raise ValueError('invalid source timestamp')
            row.pop('now_ms', None)
            self.count += 1
        print(json.dumps(row, allow_nan=False, separators=(',', ':')), flush=True)


def subscribe(topic, converter):
    try:
        import rclpy
        from rclpy.qos import QoSProfile, ReliabilityPolicy, DurabilityPolicy
        from std_msgs.msg import String
    except ImportError as exc:
        raise RuntimeError('source your ROS 2 environment or use --convert-stdin') from exc
    rclpy.init(args=[])
    node = rclpy.create_node('tactile_grip_reader', enable_rosout=False,
                              start_parameter_services=False)
    try:
        qos = QoSProfile(depth=10, reliability=ReliabilityPolicy.RELIABLE,
                         durability=DurabilityPolicy.VOLATILE)
        node.create_subscription(String, topic, lambda msg: converter.emit(msg.data), qos)
        rclpy.spin(node)
    finally:
        node.destroy_node()
        if rclpy.ok():
            rclpy.shutdown()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--convert-stdin', action='store_true', help='convert JSONL without DDS')
    group.add_argument('--topic', help='explicitly select a std_msgs/msg/String input topic')
    args = parser.parse_args()
    converter = Converter()
    if args.convert_stdin:
        for line in sys.stdin:
            converter.emit(line)
        if not converter.count:
            raise ValueError('no sample')
    else:
        subscribe(args.topic, converter)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (RuntimeError, ValueError, OverflowError, RecursionError) as error:
        print('bridge:', error, file=sys.stderr)
        sys.exit(1)
