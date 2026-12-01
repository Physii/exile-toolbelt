"""Draws icon.png (a verdigris buckle on a stitched leather strap) with the standard library only."""
import pathlib
import struct
import zlib

N = 256
SCALE = 4  # draws each pixel as 4x4 smaller ones, for smooth edges
LEATHER, STRAP, THREAD, METAL = (34, 36, 35), (58, 62, 60), (174, 178, 174), (169, 197, 183)


def in_box(x, y, left, top, right, bottom, radius):
    """Whether a point is inside a box with rounded corners."""
    dx = max(left + radius - x, 0, x - (right - radius))
    dy = max(top + radius - y, 0, y - (bottom - radius))
    return left <= x <= right and top <= y <= bottom and dx * dx + dy * dy <= radius * radius


def colour(x, y):
    """The colour at a point, or None outside the icon."""
    if not in_box(x, y, 8, 8, 248, 248, 52):
        return None
    buckle = in_box(x, y, 62, 52, 194, 204, 30) and not in_box(x, y, 88, 78, 168, 178, 12)
    if buckle or in_box(x, y, 74, 117, 186, 139, 11):  # the frame, then the pin across it
        return METAL
    if 92 <= y <= 164:
        stitched = any(in_box(x, y, left, top, left + 18, top + 6, 3) for left in (16, 40, 198, 222) for top in (101, 149))
        return THREAD if stitched else STRAP
    return LEATHER


def pixel(px, py):
    points = [colour(px + (i + .5) / SCALE, py + (j + .5) / SCALE) for i in range(SCALE) for j in range(SCALE)]
    inside = [c for c in points if c]
    if not inside:
        return (0, 0, 0, 0)
    return (*(round(sum(c[k] for c in inside) / len(inside)) for k in range(3)), round(255 * len(inside) / len(points)))


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


raw = b"".join(b"\0" + b"".join(bytes(pixel(x, y)) for x in range(N)) for y in range(N))
png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", N, N, 8, 6, 0, 0, 0))
       + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))
pathlib.Path(__file__).with_name("icon.png").write_bytes(png)
