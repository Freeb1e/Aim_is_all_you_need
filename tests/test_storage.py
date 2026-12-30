from pathlib import Path

import pytest

from aim import config


@pytest.mark.parametrize("denied", [2, 99])
def test_atomic_replace_never_exposes_a_partial_file(monkeypatch, tmp_path, denied):
    path = tmp_path / "progress.json"
    path.write_bytes(b"previous")
    original = Path.replace
    attempts = []

    def locked(temp, dst):
        assert dst.read_bytes() == b"previous"
        attempts.append(dst)
        if len(attempts) <= denied:
            raise PermissionError("reader")
        return original(temp, dst)

    monkeypatch.setattr(Path, "replace", locked)
    monkeypatch.setattr(config.time, "sleep", lambda x: None)
    if denied == 2:
        config.atomic_write(path, b"next")
        assert path.read_bytes() == b"next"
        assert len(attempts) == 3
    else:
        with pytest.raises(PermissionError):
            config.atomic_write(path, b"next")
        assert path.read_bytes() == b"previous"
    assert list(tmp_path.iterdir()) == [path]
