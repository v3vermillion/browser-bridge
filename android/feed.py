"""Shows pictures on a camera device of this machine (v4l2loopback), for the phone's camera to look at.

    feed.py /dev/video0 camera.sock      reads frames sent to the socket: YUYV, 1280x960, one after another

The newest frame is written 15 times a second until another one arrives, as a camera does; grey before the first.
It runs from before the emulator starts: the device only counts as a camera while something writes to it, and the
emulator looks for cameras once.
"""
import fcntl
import os
import socket
import struct
import sys
import threading
import time

WIDTH, HEIGHT = 1280, 960
SIZE = WIDTH * HEIGHT * 2
VIDIOC_S_FMT = 0xC0D05605
latest = bytes([110, 128]) * (SIZE // 2)


def read(name):
    global latest
    door = socket.socket(socket.AF_UNIX)
    door.bind(name)
    door.listen(1)
    while True:
        with door.accept()[0].makefile("rb") as frames:
            while len(frame := frames.read(SIZE)) == SIZE:
                latest = frame


device = open(sys.argv[1], "wb", buffering=0)
form = struct.pack("I4xIIIIIIIIIIII", 2, WIDTH, HEIGHT, 0x56595559, 1, WIDTH * 2, SIZE, 8, 0, 0, 0, 0, 0)
fcntl.ioctl(device, VIDIOC_S_FMT, bytearray(form.ljust(208, b"\0")))
device.write(latest)
if os.path.exists(sys.argv[2]):
    os.remove(sys.argv[2])
threading.Thread(target=read, args=(sys.argv[2],), daemon=True).start()
while True:
    device.write(latest)
    time.sleep(1 / 15)
