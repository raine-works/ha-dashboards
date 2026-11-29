"""Files written whole or not at all.

A recording, a clip or a chime is written beside its place as `<name>.part`,
then renamed into it in one step: a full disk or a crash mid-write leaves the
`.part` (removed when the write fails) and never a half-written file under the
real name, which would be served (or taken for a finished recording) as if it
were whole. The `.part` names match none of the served names. Run in the
executor.
"""

from __future__ import annotations

import os
from pathlib import Path
import shutil


def _partial(out: Path) -> Path:
    return out.with_name(f"{out.name}.part")


def write_whole(out: Path, data: bytes) -> None:
    """Write `data` to `out`, whole or not at all."""
    out.parent.mkdir(parents=True, exist_ok=True)
    partial = _partial(out)
    try:
        partial.write_bytes(data)
        os.replace(partial, out)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise


def move_whole(source: Path, out: Path) -> None:
    """Move `source` (maybe on another filesystem, a temp folder) to `out`,
    whole or not at all."""
    out.parent.mkdir(parents=True, exist_ok=True)
    partial = _partial(out)
    try:
        shutil.copyfile(source, partial)
        os.replace(partial, out)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    source.unlink(missing_ok=True)
