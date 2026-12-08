"""
启动前自检脚本。
校验：环境变量 / 数据库连接 / Redis 连接 / 关键 Python 依赖。
任何一项失败均以 exit code 1 退出，阻断启动流程。
"""
import os
import sys
from pathlib import Path

# ─────────────────────────────────────────────────────────────
# 确保 backend 目录加入 sys.path，以便正确导入 app 模块
# ─────────────────────────────────────────────────────────────
SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

EXIT_OK = 0
EXIT_FAIL = 1

# ─────────────────────────────────────────────────────────────
# 0. 加载 .env  (复用 app.core.env 逻辑)
# ─────────────────────────────────────────────────────────────
try:
    from app.core.env import load_dotenv

    loaded = load_dotenv(override=False)
    if loaded:
        print(f"[OK] .env 已加载: {', '.join(loaded)}")
    else:
        print("[WARN] 未找到 .env 文件，将使用系统环境变量")
except Exception as e:
    print(f"[FAIL] 加载 .env 失败: {e}")
    sys.exit(EXIT_FAIL)

# ─────────────────────────────────────────────────────────────
# 1. 必需环境变量检查
# ─────────────────────────────────────────────────────────────
REQUIRED_KEYS = [
    # AI / LLM
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "OPENAI_MODEL_NAME",
    # 数据库 (三库)
    "SHARED_DB_URL",
    "BIZ_DB_URL",
    "WORKFLOW_DB_URL",
    # 安全
    "JWT_SECRET_KEY",
    "AES_SECRET_KEY",
    "CRYPTO_AES_KEY",
    "CRYPTO_AES_IV",
    # Redis
    "REDIS_URL",
]

missing_keys: list[str] = []
for key in REQUIRED_KEYS:
    val = os.getenv(key)
    if not val:
        missing_keys.append(key)

if missing_keys:
    print(f"[FAIL] 缺少必需环境变量: {', '.join(missing_keys)}")
    sys.exit(EXIT_FAIL)
print("[OK] 必需环境变量检查通过")

# ─────────────────────────────────────────────────────────────
# 2. 数据库连接检查
# ─────────────────────────────────────────────────────────────
from app.core.database import SHARED_DB_URL, BIZ_DB_URL, WORKFLOW_DB_URL
from sqlalchemy import create_engine, text

DB_CONFIGS = {
    "shared (sys_AppData)": SHARED_DB_URL,
    "biz (biz_CoreData)": BIZ_DB_URL,
    "workflow (workflow_db)": WORKFLOW_DB_URL,
}

db_ok = True
for name, url in DB_CONFIGS.items():
    try:
        safe_url = url[:url.index("@") + 1] + "***" if "@" in url else url
        print(f"  检查 {name}: {safe_url}")
        engine = create_engine(url, pool_pre_ping=True, connect_args={"connect_timeout": 5} if url.startswith("mysql") else {})
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        engine.dispose()
        print(f"  [OK] {name} 连接成功")
    except Exception as e:
        db_ok = False
        print(f"  [FAIL] {name} 连接失败: {e}")

if not db_ok:
    print("[FAIL] 数据库连接检查未通过")
    sys.exit(EXIT_FAIL)
print("[OK] 数据库连接检查通过")

# ─────────────────────────────────────────────────────────────
# 3. Redis 连接检查 (同步 ping)
# ─────────────────────────────────────────────────────────────
REDIS_URL = os.getenv("REDIS_URL", "redis://127.0.0.1:6379/2")

try:
    import redis

    r = redis.from_url(REDIS_URL, socket_connect_timeout=5)
    r.ping()
    r.close()
    print("[OK] Redis 连接正常")
except Exception as e:
    print(f"[WARN] Redis 连接失败 (缓存将不可用，不影响启动): {e}")

# ─────────────────────────────────────────────────────────────
# 4. 关键 Python 依赖检查
# ─────────────────────────────────────────────────────────────
# 仅检查运行期必不可少的包；可选依赖失败只警告不阻断
CRITICAL_PACKAGES: dict[str, str] = {
    "fastapi": "fastapi",
    "uvicorn": "uvicorn",
    "sqlalchemy": "sqlalchemy",
    "pymysql": "pymysql",
    "redis": "redis",
    "pydantic": "pydantic",
    "httpx": "httpx",
    "openai": "openai",
    "passlib": "passlib",
    "jose": "python-jose",
    "Crypto": "pycryptodome",
}

dep_fail = False
for import_name, pkg_name in CRITICAL_PACKAGES.items():
    try:
        __import__(import_name)
    except ImportError:
        dep_fail = True
        print(f"[FAIL] 缺少依赖包: {pkg_name} (import: {import_name})")

if dep_fail:
    print("[FAIL] 关键依赖检查未通过，请执行: pip install -e .")
    sys.exit(EXIT_FAIL)
print("[OK] 关键依赖检查通过")

# ─────────────────────────────────────────────────────────────
print("\n========================================")
print("  所有自检项通过，可以启动服务")
print("========================================")
sys.exit(EXIT_OK)
