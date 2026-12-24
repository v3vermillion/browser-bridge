# Writes moving grey-and-colour bars to a loopback camera (YUYV 640x480), to see whether Android films them.
import fcntl, struct, sys, time
W, H = 640, 480
f = open(sys.argv[1], 'wb', buffering=0)
fmt = struct.pack('I4xIIIIIIIIIIII', 2, W, H, 0x56595559, 1, W * 2, W * H * 2, 8, 0, 0, 0, 0, 0)
fcntl.ioctl(f, 0xC0D05605, bytearray(fmt.ljust(208, b'\0')))
n = 0
while True:
    row = bytearray()
    for x in range(0, W, 2):
        b = ((x // 40) + n // 10) % 2
        row += bytes([235 if b else 16, 90 if x < W // 2 else 200, 235 if b else 16, 200 if x < W // 2 else 90])
    f.write(bytes(row) * H); n += 1; time.sleep(1 / 15)
