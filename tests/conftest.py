"""Settings for every test, applied before any test imports the app."""
import os

# Tests start the real app, which reads the live TELEGRAM_TOKEN from .env
os.environ["ENABLE_EMBEDDED_BOT"] = "false"
