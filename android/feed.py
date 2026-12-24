"""Shows pictures on a camera device of this machine (v4l2loopback), for the phone's camera to look at.

    feed.py /dev/video0      reads frames from its input: YUYV, 640x480, one after another

The newest frame is written 15 times a second until another one arrives, as a camera does; grey before the first.
"""
import fcntl
import struct
import sys
import threading
import time

WIDTH, HEIGHT = 640, 480
SIZE = WIDTH * HEIGHT * 2
VIDIOC_S_FMT = 0xC0D05605
latest = bytes([110, 128]) * (SIZE // 2)
open_input = True


def read():
    global latest, open_input
    while True:
        frame = sys.stdin.buffer.read(SIZE)
        if len(frame) < SIZE:
            open_input = False
            return
        latest = frame


device = open(sys.argv[1], "wb", buffering=0)
form = struct.pack("I4xIIIIIIIIIIII", 2, WIDTH, HEIGHT, 0x56595559, 1, WIDTH * 2, SIZE, 8, 0, 0, 0, 0, 0)
fcntl.ioctl(device, VIDIOC_S_FMT, bytearray(form.ljust(208, b"\0")))
threading.Thread(target=read, daemon=True).start()
while open_input:
    device.write(latest)
    time.sleep(1 / 15)
