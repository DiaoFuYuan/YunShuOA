import os
import logging
from pathlib import Path

logger = logging.getLogger(__name__)


def _strip_quotes(value: str) -> str:
    text = (value or "").strip()
    if len(text) >= 2 and ((text[0] == text[-1]) and text[0] in ("'", '"')):
        return text[1:-1]
    return text


def load_dotenv(override: bool = False) -> list[str]:
    current = Path(__file__).resolve()
    # current: backend/app/core/env.py
    # parents[2]: backend/
    backend_dir = current.parents[2]

    env_files = [
        backend_dir / ".env",
    ]

    loaded: list[str] = []
    for env_path in env_files:
        if not env_path.exists() or not env_path.is_file():
            continue
        try:
            st_mode = env_path.stat().st_mode
            if (st_mode & 0o077) != 0:
                logger.warning(
                    ".env permission too open: %s (recommended: chmod 600)",
                    str(env_path),
                )
        except Exception:
            pass
        for line in env_path.read_text(encoding="utf-8").splitlines():
            raw = (line or "").strip()
            if not raw or raw.startswith("#"):
                continue
            if "=" not in raw:
                continue

            key, value = raw.split("=", 1)
            key = (key or "").strip()
            if not key:
                continue
            # Strip inline comments
            if "#" in value:
                value = value.split("#", 1)[0]

            value = _strip_quotes(value)

            if override or not os.getenv(key):
                os.environ[key] = value
        loaded.append(str(env_path))

    return loaded


load_dotenv()
