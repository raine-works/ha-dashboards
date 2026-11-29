"""The announcements' own sounds: a holiday's sounds (copied into `sounds/` by
the build) and a plain two-note chime made here, so no sound file needs a
licence. announce.py joins one in front of each message (chimes.py has the
house's uploaded ones).
"""

from __future__ import annotations

from functools import cache
import io
import math
from pathlib import Path
import struct
import wave

SOUNDS = Path(__file__).parent / "sounds"
RATE = 22050


@cache
def chime_wav() -> bytes:
    """A soft two-note chime (E5 then C5, each ringing out), 16-bit mono WAV."""
    samples: list[int] = []
    for start, freq in ((0.0, 659.25), (0.28, 523.25)):
        offset = int(start * RATE)
        length = int(0.9 * RATE)
        if len(samples) < offset + length:
            samples += [0] * (offset + length - len(samples))
        for i in range(length):
            t = i / RATE
            # A bell's attack (5ms) and decay, a quiet octave above for shimmer
            envelope = min(1.0, t / 0.005) * math.exp(-t * 5)
            tone = math.sin(2 * math.pi * freq * t)
            tone += 0.25 * math.sin(4 * math.pi * freq * t)
            samples[offset + i] += int(9000 * envelope * tone)
    # 250ms of silence after, so the speech doesn't start on the last note's tail
    samples += [0] * int(0.25 * RATE)
    clipped = (max(-32767, min(32767, s)) for s in samples)
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(RATE)
        wav.writeframes(b"".join(struct.pack("<h", s) for s in clipped))
    return out.getvalue()
