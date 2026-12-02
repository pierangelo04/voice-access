#!/usr/bin/env python3
"""Drive the macOS screen via Quartz CGEvent / AppKit.

Usage: macos-input.py <command> [args...]
  move x y                     move pointer
  click x y [button] [clicks]  click (button: left|right|middle, clicks: 1|2)
  type                         type stdin as Unicode keystrokes
  key <keycode> <flags>        press one key (CGKeyCode + CGEventFlags)
  scroll x y dx dy             scroll wheel at a point (dy>0 = up)
  drag x1 y1 x2 y2             press, drag, release
  open <app name>              open / bring-to-front an app (via `open -a`)
  screensize                   print {"width": N, "height": N} as JSON

Runs only on macOS. Needs the Accessibility permission for the process
running it (System Settings -> Privacy & Security -> Accessibility);
without it macOS silently drops the synthetic events. Uses only the
system Python 3 + PyObjC (Quartz/AppKit), both shipped with macOS —
no third-party install.

Exit code 0 on success, 1 with the error on stderr otherwise.
"""

import json
import subprocess
import sys
import time

try:
    import Quartz
except ImportError as e:  # pragma: no cover - only happens off macOS
    sys.stderr.write(f"Quartz (PyObjC) unavailable: {e}\n")
    sys.exit(1)

MOUSE_BUTTONS = {"left": 0, "right": 1, "middle": 2}
DOWN = {0: Quartz.kCGEventLeftMouseDown,
        1: Quartz.kCGEventRightMouseDown,
        2: Quartz.kCGEventOtherMouseDown}
UP = {0: Quartz.kCGEventLeftMouseUp,
      1: Quartz.kCGEventRightMouseUp,
      2: Quartz.kCGEventOtherMouseUp}
DRAGGED = {0: Quartz.kCGEventLeftMouseDragged,
           1: Quartz.kCGEventRightMouseDragged,
           2: Quartz.kCGEventOtherMouseDragged}


def _post(event):
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, event)


def _point(x, y):
    return Quartz.CGPoint(float(x), float(y))


def do_move(x, y):
    event = Quartz.CGEventCreateMouseEvent(
        None, Quartz.kCGEventMouseMoved, _point(x, y), 0)
    _post(event)


def do_click(x, y, button="left", clicks=1):
    b = MOUSE_BUTTONS[button]
    for i in range(max(1, clicks)):
        down = Quartz.CGEventCreateMouseEvent(
            None, DOWN[b], _point(x, y), b)
        Quartz.CGEventSetIntegerValueField(
            down, Quartz.kCGMouseEventClickState, i + 1)
        _post(down)
        up = Quartz.CGEventCreateMouseEvent(None, UP[b], _point(x, y), b)
        Quartz.CGEventSetIntegerValueField(
            up, Quartz.kCGMouseEventClickState, i + 1)
        _post(up)
        if i + 1 < clicks:
            time.sleep(0.05)


def do_type(text):
    for ch in text:
        event = Quartz.CGEventCreateKeyboardEvent(None, 0, True)
        Quartz.CGEventKeyboardSetUnicodeString(event, len(ch), ch)
        _post(event)
        up = Quartz.CGEventCreateKeyboardEvent(None, 0, False)
        Quartz.CGEventKeyboardSetUnicodeString(up, len(ch), ch)
        _post(up)


def do_key(keycode, flags):
    down = Quartz.CGEventCreateKeyboardEvent(None, int(keycode), True)
    Quartz.CGEventSetFlags(down, int(flags))
    _post(down)
    up = Quartz.CGEventCreateKeyboardEvent(None, int(keycode), False)
    Quartz.CGEventSetFlags(up, int(flags))
    _post(up)


def do_scroll(x, y, dx, dy):
    # Quartz: positive deltaY scrolls up, positive deltaX scrolls right.
    event = Quartz.CGEventCreateScrollWheelEvent(
        None, Quartz.kCGScrollEventUnitPixel, 2, int(dy), int(dx))
    Quartz.CGEventSetLocation(event, _point(x, y))
    _post(event)


def do_drag(x1, y1, x2, y2):
    down = Quartz.CGEventCreateMouseEvent(
        None, Quartz.kCGEventLeftMouseDown, _point(x1, y1), 0)
    _post(down)
    for step in range(1, 11):
        px = float(x1) + (float(x2) - float(x1)) * step / 10
        py = float(y1) + (float(y2) - float(y1)) * step / 10
        dragged = Quartz.CGEventCreateMouseEvent(
            None, Quartz.kCGEventLeftMouseDragged, Quartz.CGPoint(px, py), 0)
        _post(dragged)
        time.sleep(0.01)
    up = Quartz.CGEventCreateMouseEvent(
        None, Quartz.kCGEventLeftMouseUp, _point(x2, y2), 0)
    _post(up)


def do_open(app):
    result = subprocess.run(["open", "-a", app],
                            capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or f"cannot open {app!r}")


def do_screensize():
    bounds = Quartz.CGDisplayBounds(Quartz.CGMainDisplayID())
    print(json.dumps({"width": int(bounds.size.width),
                      "height": int(bounds.size.height)}))


def main(argv):
    if len(argv) < 2:
        sys.stderr.write(__doc__)
        return 1
    cmd = argv[1]
    try:
        if cmd == "move":
            do_move(argv[2], argv[3])
        elif cmd == "click":
            do_click(argv[2], argv[3],
                     argv[4] if len(argv) > 4 else "left",
                     int(argv[5]) if len(argv) > 5 else 1)
        elif cmd == "type":
            do_type(sys.stdin.read())
        elif cmd == "key":
            do_key(argv[2], argv[3])
        elif cmd == "scroll":
            do_scroll(argv[2], argv[3], argv[4], argv[5])
        elif cmd == "drag":
            do_drag(argv[2], argv[3], argv[4], argv[5])
        elif cmd == "open":
            do_open(" ".join(argv[2:]))
        elif cmd == "screensize":
            do_screensize()
        else:
            sys.stderr.write(f"unknown command: {cmd}\n")
            return 1
    except Exception as e:  # noqa: BLE001 - report any failure plainly
        sys.stderr.write(f"{type(e).__name__}: {e}\n")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
