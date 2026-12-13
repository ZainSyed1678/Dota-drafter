import json
import os
import pickle
import tarfile
import tempfile
import urllib.request
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from app.config import settings
from app.logger import get_logger

log = get_logger("dota-api.model-loader")


def download_release(version: str, base_dir: str) -> str:
    """Fetch a model release into base_dir/<version> and return the version.

    Each release (tag model-<version>) carries one asset, model.tar.gz, with the model
    files at its root. version="latest" uses GitHub's latest-release link (no API call,
    so no rate limit) and reads the real version from the archive's metadata.json.
    """
    path = "latest/download" if version == "latest" else f"download/model-{version}"
    url = f"https://github.com/{settings.MODEL_RELEASE_REPO}/releases/{path}/model.tar.gz"
    log.info(f"Downloading model {version} from {url}")
    with tempfile.TemporaryDirectory() as tmp:
        archive = os.path.join(tmp, "model.tar.gz")
        urllib.request.urlretrieve(url, archive)
        staging = os.path.join(tmp, "staging")
        with tarfile.open(archive) as tar:
            members = tar.getmembers()
            for m in members:  # plain files/dirs inside the archive only (no links, no ../ or absolute paths)
                name = os.path.normpath(m.name)
                if not (m.isfile() or m.isdir()) or os.path.isabs(name) or name.startswith(".."):
                    raise RuntimeError(f"unsafe entry in model archive: {m.name}")
            tar.extractall(staging, members=members)
        if version == "latest":
            with open(os.path.join(staging, "metadata.json"), encoding="utf-8") as f:
                version = json.load(f)["version"]
        target = os.path.join(base_dir, version)
        if not os.path.isdir(target):
            os.makedirs(base_dir, exist_ok=True)
            os.replace(staging, target)
    return version


def feature_layout(model: Any, n_heroes: int) -> Optional[str]:
    """Return "full" (n+3 features) or "masked" (n+7) for model.pkl; raise if it fits neither.

    These are the only two vectors scoring.compute_model_win_prob can build.
    """
    if model is None:
        return None
    if hasattr(model, "num_feature"):
        n_features = model.num_feature()
    else:
        n_features = getattr(model, "n_features_in_", None)
    layouts = {n_heroes + 3: "full", n_heroes + 7: "masked"}
    if n_features not in layouts:
        raise RuntimeError(
            f"model.pkl expects {n_features} features, but scoring builds "
            f"{n_heroes + 3} (full) or {n_heroes + 7} (masked) for {n_heroes} heroes"
        )
    return layouts[n_features]


# A hero needs this many (patch-weighted) training games before the model may suggest it.
# Established heroes have 4,000+; a newly released one starts near zero.
MIN_GAMES_TO_SUGGEST = 1000


class ModelStore:
    def __init__(self):
        self.hero_map: Dict[int, str] = {}
        self.heroes_list: List[Dict[str, Any]] = []
        self.matchup_matrix: Dict[Tuple[int, int], float] = {}
        self.matchup_samples: Dict[Tuple[int, int], int] = {}
        self.synergy_matrix: Dict[Tuple[int, int], float] = {}
        self.synergy_samples: Dict[Tuple[int, int], int] = {}
        self.hero_roles: Dict[int, List[str]] = {}
        self.hero_avg_matchup: Dict[int, float] = {}
        self.hero_winrate: Dict[int, float] = {}
        self.prior: float = 0.50  # mean hero winrate, the default for unseen heroes
        self.hero_games: Dict[int, int] = {}
        self.combiner_weights: Dict[str, float] = {
            'matchup': 1.5604,
            'synergy': 1.5120,
            'winrate': 0.9607,
            'model': 2.2110,
            'intercept': 0.1035,
        }
        self.ml_model: Any = None
        self.feature_layout: Optional[str] = None
        self.hero_role_distributions: Dict[int, Dict[str, float]] = {}
        self.role_matchup_matrix: Dict[Tuple[int, int, str, str], float] = {}
        self.id_to_name: Dict[int, str] = {}
        self.name_to_id: Dict[str, int] = {}
        self.sorted_hero_ids: List[int] = []
        self.candidates: List[int] = []  # heroes with enough games to be suggested
        self.hero_to_idx: Dict[int, int] = {}

        self.metadata: Dict[str, Any] = {
            "version": "v2.2.0",
            "loaded_at": None,
            "status": "missing_core_files",
            "files": {},
            "combiner_weights": self.combiner_weights,
            "data_freshness": {},
        }

    def load(self, version: Optional[str] = None) -> bool:
        base_dir = settings.MODEL_DIR
        target_dir = base_dir

        if version == "latest":
            try:
                version = download_release("latest", base_dir)
            except Exception as e:
                # No release reachable: fall back to the newest model on disk
                log.warning(f"Could not fetch latest model release ({e}); using newest model on disk")
                version = None

        if version:
            target_dir = os.path.join(base_dir, version)
            if not os.path.isdir(target_dir):
                try:
                    download_release(version, base_dir)
                except Exception as e:
                    # Keep whatever model is already loaded
                    log.error(f"Model {version} not on disk and download failed: {e}")
                    self.metadata["error"] = f"model {version} unavailable: {e}"
                    return False
        elif os.path.isdir(base_dir):
            subdirs = [
                d for d in os.listdir(base_dir)
                if os.path.isdir(os.path.join(base_dir, d)) and not d.startswith(".")
                and os.path.exists(os.path.join(base_dir, d, "matchup.pkl"))
            ]
            if subdirs:
                subdirs.sort(reverse=True)
                target_dir = os.path.join(base_dir, subdirs[0])

        log.info(f"Loading model artifacts from {target_dir}")
        temp_files = {}

        def _safe_load(name: str, required: bool = True):
            path = os.path.join(target_dir, name)
            if not os.path.exists(path):
                path = os.path.join(base_dir, name)
                if not os.path.exists(path):
                    if required:
                        raise RuntimeError(f"Required model file missing: {path}")
                    return None

            stat = os.stat(path)
            temp_files[name] = {
                "size_bytes": stat.st_size,
                "modified_at": datetime.fromtimestamp(stat.st_mtime).isoformat(),
            }
            with open(path, "rb") as f:
                return pickle.load(f)

        try:
            new_hero_map = _safe_load("hero_map.pkl")
            new_matchup = _safe_load("matchup.pkl")
            new_synergy = _safe_load("synergy.pkl")
            new_roles = _safe_load("roles.pkl")

            new_ml_model = _safe_load("model.pkl", required=False)
            new_matchup_samples = _safe_load("matchup_samples.pkl", required=False) or {}
            new_synergy_samples = _safe_load("synergy_samples.pkl", required=False) or {}
            new_weights = _safe_load("combiner_weights.pkl", required=False) or {}
            new_avg = _safe_load("hero_avg_matchup.pkl", required=False) or {}
            new_winrate = _safe_load("hero_winrate.pkl", required=False) or {}
            new_role_dists = _safe_load("role_distributions.pkl", required=False) or {}
            new_role_matchup = _safe_load("role_matchup.pkl", required=False) or {}

            # Reject a model whose input size the scoring code cannot build
            new_layout = feature_layout(new_ml_model, len(new_hero_map))
            if new_weights.get("is_masked") and new_layout == "full":
                raise RuntimeError("combiner_weights.pkl says masked, but model.pkl has the full layout")

            # Metadata.json
            meta_path = os.path.join(target_dir, "metadata.json")
            if not os.path.exists(meta_path):
                meta_path = os.path.join(base_dir, "metadata.json")
            disk_meta = {}
            if os.path.exists(meta_path):
                try:
                    with open(meta_path, "r", encoding="utf-8") as f:
                        disk_meta = json.load(f)
                except Exception as e:
                    log.warning(f"Failed to read metadata.json: {e}")

            # Heroes metadata.json
            heroes_meta_path = os.path.join(target_dir, "heroes_metadata.json")
            if not os.path.exists(heroes_meta_path):
                heroes_meta_path = os.path.join(base_dir, "heroes_metadata.json")
            new_heroes_list = []
            if os.path.exists(heroes_meta_path):
                try:
                    with open(heroes_meta_path, "r", encoding="utf-8") as f:
                        new_heroes_list = json.load(f)
                except Exception as e:
                    log.warning(f"Failed to read heroes_metadata.json: {e}")

            # Heroes released after this model was trained: the repo's own list adds them, so they
            # can be picked, banned and reviewed. Feature code gives unknown heroes neutral values.
            repo_heroes_path = os.path.join(base_dir, "heroes_metadata.json")
            if new_heroes_list and os.path.exists(repo_heroes_path):
                try:
                    with open(repo_heroes_path, "r", encoding="utf-8") as f:
                        listed = {h["id"] for h in new_heroes_list}
                        new_heroes_list += [h for h in json.load(f) if h["id"] not in listed]
                except Exception as e:
                    log.warning(f"Failed to read {repo_heroes_path}: {e}")
            new_names = {**{h["id"]: h["name"] for h in new_heroes_list}, **new_hero_map}

            # Atomic swap
            self.hero_map = new_hero_map
            self.matchup_matrix = new_matchup
            self.matchup_samples = new_matchup_samples
            self.synergy_matrix = new_synergy
            self.synergy_samples = new_synergy_samples
            self.hero_roles = new_roles
            self.ml_model = new_ml_model
            self.feature_layout = new_layout
            self.hero_role_distributions = new_role_dists
            self.role_matchup_matrix = new_role_matchup
            self.hero_avg_matchup = new_avg
            self.hero_winrate = new_winrate
            self.prior = float(sum(new_winrate.values()) / len(new_winrate)) if new_winrate else 0.50
            hero_games: Dict[int, int] = {}
            for (h, _), n in new_matchup_samples.items():
                hero_games[h] = hero_games.get(h, 0) + n
            self.hero_games = {h: n // 5 for h, n in hero_games.items()}  # each game has 5 opponents
            if new_weights:
                self.combiner_weights = new_weights

            self.id_to_name = new_names
            self.name_to_id = {v.lower(): k for k, v in new_names.items()}
            self.sorted_hero_ids = sorted(list(new_hero_map.keys()))
            self.hero_to_idx = {h: i for i, h in enumerate(self.sorted_hero_ids)}

            # Models without sample counts can't be checked, so all their heroes stay eligible
            self.candidates = [h for h in self.sorted_hero_ids
                               if not self.hero_games or self.hero_games.get(h, 0) >= MIN_GAMES_TO_SUGGEST]

            if new_heroes_list:
                eligible = set(self.candidates)
                self.heroes_list = [{**h, "suggestable": h["id"] in eligible} for h in new_heroes_list]
            else:
                self.heroes_list = [
                    {
                        "id": hid,
                        "name": hname,
                        "roles": self.hero_roles.get(hid, ["offlane"]),
                        "attribute": "all",
                        "image_url": f"https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/{hname.lower().replace(' ', '_').replace('-', '')}.png"
                    }
                    for hid, hname in sorted(new_hero_map.items(), key=lambda x: x[1])
                ]

            self.metadata["status"] = "ready"
            self.metadata["loaded_at"] = datetime.now().isoformat()
            self.metadata["model_path"] = target_dir
            self.metadata["files"] = temp_files
            self.metadata["combiner_weights"] = self.combiner_weights
            self.metadata["feature_layout"] = new_layout
            self.metadata.pop("error", None)
            if disk_meta:
                self.metadata.update(disk_meta)

            log.info(f"Loaded model version {self.metadata.get('version', 'unknown')} ({len(self.hero_map)} heroes)")
            return True

        except Exception as e:
            log.error(f"Error loading models: {e}", exc_info=True)
            self.metadata["status"] = "missing_core_files"
            self.metadata["error"] = str(e)
            return False


store = ModelStore()
store.load(settings.MODEL_VERSION)
