import os
from typing import List, Optional

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    ENV: str = "production"  # "development", "staging", "production"
    DEBUG: bool = False
    PORT: int = 8000
    HOST: str = "0.0.0.0"

    MODEL_DIR: str = os.path.join(os.path.dirname(os.path.dirname(__file__)), "model")
    # Model to load at startup. A version not in MODEL_DIR is downloaded from the GitHub
    # release tagged model-<version> (asset model.tar.gz). "latest" = newest release, falling
    # back to disk if GitHub is unreachable. Unset = newest folder on disk.
    MODEL_VERSION: Optional[str] = None
    MODEL_RELEASE_REPO: str = "ZainSyed1678/Dota-drafter"
    DATABASE_URL: Optional[str] = None
    PREDICTION_ENGINE: str = "combined"  # "combined", "ml", or "heuristic"
    TELEGRAM_TOKEN: Optional[str] = None
    ENABLE_EMBEDDED_BOT: bool = True
    ADMIN_API_KEY: Optional[str] = None

    CORS_ORIGINS: List[str] = ["*"]
    CACHE_SIZE: int = 1024
    RATE_LIMIT_PER_MINUTE: int = 120

    class Config:
        env_file = ".env"
        extra = "ignore"


settings = Settings()
