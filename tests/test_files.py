"""Files written whole or not at all: never a half-written one under its name."""

from pathlib import Path

import pytest

from custom_components.raineworks_dashboards import files


def test_written_whole(tmp_path: Path) -> None:
    out = tmp_path / "clips" / "a.mp3"
    files.write_whole(out, b"ID3 audio")
    assert out.read_bytes() == b"ID3 audio"
    assert sorted(p.name for p in out.parent.iterdir()) == ["a.mp3"]


def test_a_failed_write_leaves_nothing_under_its_name(
    tmp_path: Path, monkeypatch
) -> None:
    """A full disk mid-write: no file by the real name (it'd be served as if
    whole), and no leftover part."""
    out = tmp_path / "a.mp3"

    def full(self, data):
        Path.write_text(self, "half")
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(Path, "write_bytes", full)
    with pytest.raises(OSError, match="No space"):
        files.write_whole(out, b"ID3 audio")
    assert list(tmp_path.iterdir()) == []


def test_moved_whole_from_another_folder(tmp_path: Path, monkeypatch) -> None:
    source = tmp_path / "tmp" / "joined.mp3"
    source.parent.mkdir()
    source.write_bytes(b"ID3 joined")
    out = tmp_path / "speech" / "daily-brief.mp3"
    files.move_whole(source, out)
    assert out.read_bytes() == b"ID3 joined" and not source.exists()

    # A copy that fails partway: nothing under the name, the source kept
    source.write_bytes(b"ID3 again")
    other = tmp_path / "speech" / "daily-scripture.mp3"

    def broken(src, dst):
        Path(dst).write_bytes(b"ID3 ag")
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(files.shutil, "copyfile", broken)
    with pytest.raises(OSError):
        files.move_whole(source, other)
    assert not other.exists() and source.exists()
    assert sorted(p.name for p in out.parent.iterdir()) == ["daily-brief.mp3"]
