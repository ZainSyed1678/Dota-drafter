"""The loaded model.pkl must accept exactly the feature vector scoring builds.

Regression for 2026-12-06: a 134-feature model was served by code building 130,
every prediction raised inside LightGBM and silently fell back to 0.5.
"""

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

backend_path = Path(__file__).resolve().parent.parent / "backend"
if str(backend_path) not in sys.path:
    sys.path.insert(0, str(backend_path))

import tarfile

from app import model_loader, scoring
from app.model_loader import download_release, feature_layout, store


def _fake_model(n_features):
    return SimpleNamespace(num_feature=lambda: n_features)


def test_layout_detection():
    assert feature_layout(_fake_model(130), 127) == "full"
    assert feature_layout(_fake_model(134), 127) == "masked"
    assert feature_layout(None, 127) is None


def test_mismatched_model_is_rejected():
    with pytest.raises(RuntimeError, match="expects 131 features"):
        feature_layout(_fake_model(131), 127)


def test_loaded_model_predicts_without_fallback(caplog):
    assert store.metadata["status"] == "ready"
    if store.ml_model is None:
        pytest.skip("no model.pkl in this checkout")
    ids = store.sorted_hero_ids
    with caplog.at_level("ERROR"):
        p = scoring.compute_model_win_prob(ids[0], ids[1:4], ids[4:6])
    assert "falling back" not in caplog.text
    assert 0.0 < p < 1.0 and p != 0.5


def test_download_release_extracts_into_version_dir(tmp_path, monkeypatch):
    src = tmp_path / "src"
    src.mkdir()
    (src / "metadata.json").write_text('{"version": "v9"}')
    archive = tmp_path / "v9.tar.gz"
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(src / "metadata.json", arcname="metadata.json")

    urls = []
    def fake_retrieve(url, dest):
        urls.append(url)
        Path(dest).write_bytes(archive.read_bytes())
    monkeypatch.setattr(model_loader.urllib.request, "urlretrieve", fake_retrieve)

    assert download_release("v9", str(tmp_path / "models")) == "v9"
    assert urls[0].endswith("/releases/download/model-v9/model.tar.gz")
    assert (tmp_path / "models" / "v9" / "metadata.json").read_text() == '{"version": "v9"}'

    # "latest" uses the redirect link and takes its folder name from metadata.json
    assert download_release("latest", str(tmp_path / "latest_models")) == "v9"
    assert urls[1].endswith("/releases/latest/download/model.tar.gz")
    assert (tmp_path / "latest_models" / "v9" / "metadata.json").exists()


def test_missing_version_keeps_current_model(monkeypatch):
    def offline(url, dest):
        raise OSError("offline")
    monkeypatch.setattr(model_loader.urllib.request, "urlretrieve", offline)
    before = store.metadata["version"]
    assert store.load(version="v1999.01.01") is False
    assert store.metadata["version"] == before and store.metadata["status"] == "ready"
    store.metadata.pop("error", None)


def test_download_release_rejects_path_traversal(tmp_path, monkeypatch):
    evil = tmp_path / "evil.txt"
    evil.write_text("x")
    archive = tmp_path / "bad.tar.gz"
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(evil, arcname="../escaped.txt")
    monkeypatch.setattr(model_loader.urllib.request, "urlretrieve",
                        lambda url, dest: Path(dest).write_bytes(archive.read_bytes()))
    with pytest.raises(RuntimeError, match="unsafe entry"):
        download_release("v9", str(tmp_path / "models"))
    assert not (tmp_path / "escaped.txt").exists()


def test_latest_falls_back_to_disk_when_offline(monkeypatch):
    def offline(url, dest):
        raise OSError("offline")
    monkeypatch.setattr(model_loader.urllib.request, "urlretrieve", offline)
    assert store.load(version="latest") is True
    assert store.metadata["status"] == "ready"
