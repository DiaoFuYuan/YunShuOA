"""现场视频自动压缩，并统一转成浏览器可直接播放的 H.264

上传接口把视频原样落盘后调用 ``schedule_compress()``，本模块在后台用 ffmpeg
重编码为 H.264 + AAC 的 mp4；**编码不合规时强制替换**，编码已合规时再按体积
收益决定是否替换。

WHY 必须强制 H.264（2026-12-04）
--------------------------------
Chromium 播放 HEVC / H.265 几乎只能走平台硬件解码，解出的帧以「视频叠加层」
直接贴屏；该叠加层只支持轴对齐变换（缩放 / 平移 / 180° 翻转），**不支持
90° / 270° 旋转**。因此线上出现「HEVC 视频旋转 90° 就黑屏、旋转 180° 正常、
H.264 视频一切正常」的现象。

原先只按「体积是否降到 90% 以下」决定是否替换，而手机 720p 的 HEVC 原片本来
就只有 2~3MB，转 H.264 反而更大 → 原片被保留 → 兼容问题永远修不掉。所以改成
先探测编码：不是 ``h264 + yuv420p + avc1`` 就无条件转码，与体积无关。

设计要点
--------
1. **串行 + 全局互斥**：gunicorn 以 ``--preload`` 启动时本线程只跑在 master
   进程里；另外用 ``flock`` 保证即便多个 worker 同时触发，也只有一个进程在
   压缩，避免多路 ffmpeg 打满 CPU 拖慢 API 与 OCR。
2. **原子替换**：输出先写 ``<file>.tmp``，成功后 ``os.replace`` 覆盖原文件。
   下载/播放请求要么读到完整旧文件，要么读到完整新文件，不会读到半个文件。
3. **失败保底**：ffmpeg 缺失、超时、报错、压缩后无明显收益 → 保留原文件并
   写“已完成”标记，不再重复尝试，业务可用性不受影响。
4. **低优先级**：进程内 ``os.nice(+10)``，ffmpeg 限 ``-threads 2``。
5. **幂等**：以 ``.compress_state/<hash>.done`` 标记已处理文件，标记内容为
   ``v2|codec|pix_fmt|tag|时间``；启动时把旧的 v1 标记升级为 v2（已合规的
   文件只补标记不重编码，不合规的删标记等待重转），服务重启后不会重复压缩。
6. **多目录**：逻辑与业务模块无关，默认处理弃降现场视频目录，并自动纳入取证
   （qzsj）视频目录；可用 ``SC_VIDEO_COMPRESS_EXTRA_DIRS`` 追加。

环境变量（默认值即推荐值）
--------------------------
SC_QJGL_VIDEO_COMPRESS_ENABLED   1      是否启用压缩
SC_QJGL_VIDEO_COMPRESS_CRF       26     H.264 质量（越小越清晰、体积越大）
SC_QJGL_VIDEO_COMPRESS_PRESET    veryfast
SC_QJGL_VIDEO_COMPRESS_MAX_HEIGHT 1080  长边上限（不放大）
SC_QJGL_VIDEO_COMPRESS_THREADS   2      ffmpeg 线程数
SC_QJGL_VIDEO_COMPRESS_INTERVAL  60     兜底扫描间隔（秒）
SC_QJGL_VIDEO_COMPRESS_TIMEOUT   1800   单个文件压缩超时（秒）
SC_QJGL_VIDEO_COMPRESS_MIN_GAIN  0.9    体积降到原文件 90% 以下才替换（仅限已合规编码）
SC_VIDEO_COMPRESS_EXTRA_DIRS     ""     额外视频目录，逗号分隔
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import subprocess
import threading
import time

logger = logging.getLogger(__name__)

# 与 sc_qjgl_service.VIDEO_DIR 保持一致（此处独立定义，避免循环导入）
VIDEO_DIR = os.getenv(
    "SC_QJGL_VIDEO_DIR", "/opt/yunshuoa/xcx_data/sc/qjgl/video"
)

# 取证（qzsj）视频目录：与 sc_collection_service.UPLOAD_ROOT 保持一致
_COLLECTION_ROOT = (
    os.getenv("SC_COLLECTION_UPLOAD_DIR")
    or "/opt/yunshuoa/xcx_data/sc"
).rstrip("/")

FFMPEG = shutil.which("ffmpeg") or "/usr/bin/ffmpeg"
FFPROBE = shutil.which("ffprobe") or "/usr/bin/ffprobe"

_VIDEO_EXTS = frozenset(
    {".mp4", ".mov", ".avi", ".webm", ".mkv", ".mpg", ".mpeg", ".3gp"}
)
_STATE_DIR_NAME = ".compress_state"
_LOCK_NAME = ".compress.lock"

# 标记格式版本。v1 只写时间戳，无法区分「已压缩」和「收益不足保留的 HEVC 原片」
_MARKER_VERSION = "v2"

# 浏览器可直接解码的组合（不依赖不支持旋转的硬件叠加层）
_PLAYABLE_CODECS = frozenset({"h264"})
_PLAYABLE_PIX_FMTS = frozenset({"yuv420p"})
_PLAYABLE_TAGS = frozenset({"avc1"})

_started = False
_start_lock = threading.Lock()
_running = threading.Lock()
# 旧标记迁移每个进程只跑一次（幂等，多进程同时跑也安全）
_legacy_migrated = False


# ──────────────────────────────── 配置 ────────────────────────────────

def _enabled() -> bool:
    return os.getenv("SC_QJGL_VIDEO_COMPRESS_ENABLED", "1").strip().lower() not in (
        "0", "false", "no", "off",
    )


def _int_env(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


def _float_env(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


def _target_dirs() -> list[str]:
    """需要处理的视频目录（去重保序）。

    WHY 多目录：弃降现场视频与取证视频走的是两套上传接口，但「浏览器要能播放
    且能旋转」的要求一样，所以共用同一套转码逻辑。
    """
    candidates = [VIDEO_DIR, os.path.join(_COLLECTION_ROOT, "qzsj", "video")]
    extra = os.getenv("SC_VIDEO_COMPRESS_EXTRA_DIRS", "")
    candidates.extend(item.strip() for item in extra.split(",") if item.strip())

    result: list[str] = []
    seen: set[str] = set()
    for path in candidates:
        normalized = os.path.normpath(path)
        if normalized in seen:
            continue
        seen.add(normalized)
        if normalized == os.path.normpath(VIDEO_DIR) or os.path.isdir(normalized):
            result.append(normalized)
    return result


# ──────────────────────────────── 状态标记 ────────────────────────────────

def _state_dir(video_dir: str) -> str:
    path = os.path.join(video_dir, _STATE_DIR_NAME)
    os.makedirs(path, exist_ok=True)
    return path


def _marker_path(video_dir: str, filename: str) -> str:
    digest = hashlib.sha1(filename.encode("utf-8")).hexdigest()[:16]
    return os.path.join(_state_dir(video_dir), digest + ".done")


def _is_done(video_dir: str, filename: str) -> bool:
    """仅当标记是 v2 格式才算完成。

    WHY：v1 标记只有一个时间戳，无法区分「已压缩」和「因收益不足保留的 HEVC
    原片」。旧标记一律视为未完成，交给 ``_migrate_legacy_markers()`` 探测后
    再决定是补标记还是重转。
    """
    try:
        with open(_marker_path(video_dir, filename), "r", encoding="utf-8") as fh:
            return fh.readline().strip().startswith(_MARKER_VERSION + "|")
    except OSError:
        return False


def _mark_done(video_dir: str, filename: str, info: dict | None = None) -> None:
    payload = info or {}
    content = "%s|%s|%s|%s|%s\n" % (
        _MARKER_VERSION,
        payload.get("codec", ""),
        payload.get("pix_fmt", ""),
        payload.get("tag", ""),
        time.strftime("%Y-%m-%d %H:%M:%S"),
    )
    try:
        with open(_marker_path(video_dir, filename), "w", encoding="utf-8") as fh:
            fh.write(content)
    except OSError as exc:  # 标记失败不影响主流程
        logger.warning("qjgl_video_compress 写标记失败 %s: %s", filename, exc)


def _is_video_name(name: str) -> bool:
    if not name or name.startswith("."):
        return False
    return os.path.splitext(name)[1].lower() in _VIDEO_EXTS


def _pending_videos(video_dir: str) -> list[str]:
    """列出待处理视频（按修改时间升序，先处理旧文件）"""
    try:
        entries = []
        for name in os.listdir(video_dir):
            if not _is_video_name(name):
                continue
            full = os.path.join(video_dir, name)
            if not os.path.isfile(full) or _is_done(video_dir, name):
                continue
            entries.append((os.path.getmtime(full), name))
        entries.sort()
        return [name for _, name in entries]
    except OSError as exc:
        logger.warning("qjgl_video_compress 扫描目录失败 dir=%s: %s", video_dir, exc)
        return []


def _cleanup_orphan_markers(video_dir: str) -> None:
    """清理视频已被删除的残留标记（删除工单时只删视频，不管标记）"""
    try:
        state_dir = _state_dir(video_dir)
        alive = set()
        for name in os.listdir(video_dir):
            if _is_video_name(name):
                digest = hashlib.sha1(name.encode("utf-8")).hexdigest()[:16]
                alive.add(digest + ".done")
        for marker in os.listdir(state_dir):
            if marker.endswith(".done") and marker not in alive:
                try:
                    os.remove(os.path.join(state_dir, marker))
                except OSError:
                    pass
    except OSError:
        pass


def _migrate_legacy_markers(video_dir: str) -> None:
    """把旧版（v1）标记升级为 v2，使存量 HEVC 视频自动进入重转队列。

    - 标记存在且文件已合规 → 只补写 v2 标记，**不重新编码**（省 CPU）
    - 标记存在但文件不合规 → 删掉标记，下一轮按「强制转码」处理
    """
    global _legacy_migrated
    if _legacy_migrated:
        return
    _legacy_migrated = True
    try:
        names = [n for n in os.listdir(video_dir) if _is_video_name(n)]
    except OSError:
        return
    upgraded = requeued = 0
    for name in names:
        if not os.path.isfile(_marker_path(video_dir, name)):
            continue
        if _is_done(video_dir, name):
            continue  # 已是 v2
        info = _probe_video(os.path.join(video_dir, name))
        if _is_browser_playable(info):
            _mark_done(video_dir, name, info)
            upgraded += 1
        else:
            try:
                os.remove(_marker_path(video_dir, name))
            except OSError:
                pass
            requeued += 1
    if upgraded or requeued:
        logger.info(
            "qjgl_video_compress 标记迁移完成 dir=%s upgraded=%d requeued=%d",
            video_dir, upgraded, requeued,
        )


# ──────────────────────────── 编码探测 ────────────────────────────

def _probe_video(path: str) -> dict | None:
    """读取第一条视频流的 codec / pix_fmt / tag；失败返回 None。"""
    if not (os.path.isfile(FFPROBE) and os.access(FFPROBE, os.X_OK)):
        return None
    cmd = [
        FFPROBE, "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=codec_name,pix_fmt,codec_tag_string",
        "-of", "json", path,
    ]
    try:
        proc = subprocess.run(
            cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60
        )
    except Exception as exc:  # noqa: BLE001 - 探测失败按不合规处理
        logger.warning("qjgl_video_compress 探测失败 file=%s: %s", path, exc)
        return None
    if proc.returncode != 0:
        return None
    try:
        data = json.loads(proc.stdout.decode("utf-8", "ignore") or "{}")
    except ValueError:
        return None
    streams = data.get("streams") or []
    if not streams:
        return None
    stream = streams[0]
    return {
        "codec": (stream.get("codec_name") or "").lower(),
        "pix_fmt": (stream.get("pix_fmt") or "").lower(),
        "tag": (stream.get("codec_tag_string") or "").lower(),
    }


def _is_browser_playable(info: dict | None) -> bool:
    """是否浏览器可直接解码（且不依赖不支持 90°/270° 旋转的硬件叠加层）。"""
    if not info:
        return False
    return (
        info.get("codec") in _PLAYABLE_CODECS
        and info.get("pix_fmt") in _PLAYABLE_PIX_FMTS
        and info.get("tag") in _PLAYABLE_TAGS
    )


def _describe(info: dict | None) -> str:
    if not info:
        return "probe_failed"
    return "codec:%s/pix_fmt:%s/tag:%s" % (
        info.get("codec") or "?",
        info.get("pix_fmt") or "?",
        info.get("tag") or "?",
    )


# ──────────────────────────────── 全局互斥 ────────────────────────────────

class _FileLock:
    """跨进程排他锁（Linux fcntl.flock），拿不到直接放弃本轮"""

    def __init__(self, path: str) -> None:
        self._path = path
        self._fh = None

    def __enter__(self):
        try:
            import fcntl
        except ImportError:  # 非 Linux 环境退化为进程内互斥
            return self
        try:
            os.makedirs(os.path.dirname(self._path), exist_ok=True)
            self._fh = open(self._path, "w")
            fcntl.flock(self._fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            if self._fh is not None:
                self._fh.close()
                self._fh = None
            raise _LockBusy()
        return self

    def __exit__(self, *exc_info):
        if self._fh is not None:
            try:
                import fcntl

                fcntl.flock(self._fh.fileno(), fcntl.LOCK_UN)
            except Exception:
                pass
            self._fh.close()
            self._fh = None
        return False


class _LockBusy(Exception):
    pass


# ──────────────────────────────── 压缩 ────────────────────────────────

def _build_cmd(src: str, dst: str) -> list[str]:
    max_height = _int_env("SC_QJGL_VIDEO_COMPRESS_MAX_HEIGHT", 1080)
    max_width = int(max_height * 16 / 9)
    crf = _int_env("SC_QJGL_VIDEO_COMPRESS_CRF", 26)
    preset = os.getenv("SC_QJGL_VIDEO_COMPRESS_PRESET", "veryfast")
    threads = _int_env("SC_QJGL_VIDEO_COMPRESS_THREADS", 2)

    # 只缩小不放大；force_divisible_by=2 满足 H.264 偶数尺寸要求
    scale = (
        "scale='min(%d,iw)':'min(%d,ih)':"
        "force_original_aspect_ratio=decrease:force_divisible_by=2"
        % (max_width, max_height)
    )
    return [
        FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
        "-i", src,
        "-map", "0:v:0", "-map", "0:a:0?",
        "-vf", scale,
        "-c:v", "libx264", "-preset", preset, "-crf", str(crf),
        "-pix_fmt", "yuv420p", "-profile:v", "high",
        "-c:a", "aac", "-b:a", "96k", "-ac", "2",
        "-movflags", "+faststart",
        "-threads", str(threads),
        # ffmpeg 默认按 rotation 元数据自动转正像素，再抹掉矩阵避免二次旋转
        "-map_metadata", "-1",
        "-f", "mp4",
        dst,
    ]


def _compress_one(video_dir: str, filename: str) -> None:
    src = os.path.join(video_dir, filename)
    if not os.path.isfile(src):
        return
    old_size = os.path.getsize(src)
    if old_size == 0:
        _mark_done(video_dir, filename)
        return
    if not (os.path.isfile(FFMPEG) and os.access(FFMPEG, os.X_OK)):
        logger.warning("qjgl_video_compress 跳过：未找到 ffmpeg")
        return

    # 先探测编码：不合规就强制转码，与体积收益无关（见模块 docstring）
    info = _probe_video(src)
    forced = not _is_browser_playable(info)
    reason = _describe(info)

    tmp = src + ".tmp"
    timeout = _int_env("SC_QJGL_VIDEO_COMPRESS_TIMEOUT", 1800)
    min_gain = _float_env("SC_QJGL_VIDEO_COMPRESS_MIN_GAIN", 0.9)

    started = time.time()
    try:
        proc = subprocess.run(
            _build_cmd(src, tmp),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        logger.warning(
            "qjgl_video_compress 超时放弃 file=%s size=%d timeout=%ds forced=%d",
            filename, old_size, timeout, int(forced),
        )
        _safe_remove(tmp)
        _mark_done(video_dir, filename, info)
        return
    except Exception as exc:
        logger.error("qjgl_video_compress 调用失败 file=%s: %s", filename, exc)
        _safe_remove(tmp)
        _mark_done(video_dir, filename, info)
        return

    elapsed = time.time() - started

    if proc.returncode != 0 or not os.path.isfile(tmp) or os.path.getsize(tmp) == 0:
        stderr = (proc.stderr or b"").decode("utf-8", "ignore").strip()[:500]
        logger.error(
            "qjgl_video_compress 失败 file=%s rc=%s forced=%d src=%s err=%s",
            filename, proc.returncode, int(forced), reason, stderr,
        )
        _safe_remove(tmp)
        _mark_done(video_dir, filename, info)
        return

    new_size = os.path.getsize(tmp)
    if not forced and new_size >= old_size * min_gain:
        # 编码已合规且收益不足（视频本来就很短很小），保留原片避免二次损失
        _safe_remove(tmp)
        _mark_done(video_dir, filename, info)
        logger.info(
            "qjgl_video_compress 收益不足保留原片 file=%s %.2fMB->%.2fMB %.1fs",
            filename, old_size / 1048576, new_size / 1048576, elapsed,
        )
        return

    try:
        os.replace(tmp, src)
    except OSError as exc:
        logger.error("qjgl_video_compress 替换失败 file=%s: %s", filename, exc)
        _safe_remove(tmp)
        _mark_done(video_dir, filename, info)
        return

    # 探测转码后的真实编码写进标记，避免「以为合规实际不合规」后永不重试
    _mark_done(video_dir, filename, _probe_video(src))
    logger.info(
        "qjgl_video_compress 完成 file=%s forced=%d reason=%s "
        "%.2fMB->%.2fMB 压缩比=%.1f%% 耗时=%.1fs",
        filename, int(forced), reason,
        old_size / 1048576,
        new_size / 1048576,
        new_size * 100.0 / old_size,
        elapsed,
    )


def _safe_remove(path: str) -> None:
    try:
        if os.path.isfile(path):
            os.remove(path)
    except OSError:
        pass


def _process_dir(video_dir: str) -> None:
    """处理单个目录（进入前须已持有本目录的跨进程锁）"""
    try:
        os.makedirs(video_dir, exist_ok=True)
        os.makedirs(_state_dir(video_dir), exist_ok=True)
    except OSError as exc:
        logger.warning("qjgl_video_compress 目录不可用 dir=%s: %s", video_dir, exc)
        return

    try:
        lock_ctx = _FileLock(os.path.join(video_dir, _LOCK_NAME))
        lock_ctx.__enter__()
    except _LockBusy:
        return  # 别的进程正在压，下一轮再说
    except Exception as exc:
        logger.warning("qjgl_video_compress 取锁失败 dir=%s: %s", video_dir, exc)
        return

    try:
        _migrate_legacy_markers(video_dir)
        _cleanup_orphan_markers(video_dir)
        for filename in _pending_videos(video_dir):
            if not _enabled():
                break
            _compress_one(video_dir, filename)
    finally:
        lock_ctx.__exit__(None, None, None)


def _process_pending() -> None:
    """处理所有视频目录（同一时刻仅一个进程/线程进入）"""
    if not _enabled():
        return
    if not _running.acquire(blocking=False):
        return
    try:
        for video_dir in _target_dirs():
            if not _enabled():
                break
            _process_dir(video_dir)
    finally:
        _running.release()


# ──────────────────────────────── 调度 ────────────────────────────────

def _process_dir_guarded(video_dir: str) -> None:
    """单目录处理入口：先抢进程内互斥，再按目录抢跨进程 flock。

    WHY：上传触发的即时转码与兜底扫描线程可能同时存在，避免同时跑两路
    ffmpeg 抢 CPU。
    """
    if not _running.acquire(blocking=False):
        return
    try:
        _process_dir(video_dir)
    finally:
        _running.release()


def _schedule_dir(video_dir: str) -> None:
    try:
        threading.Thread(
            target=_process_dir_guarded,
            args=(video_dir,),
            daemon=True,
            name="qjgl-video-compress-now",
        ).start()
    except Exception as exc:  # 线程创建失败不影响上传结果
        logger.warning("qjgl_video_compress 调度失败 dir=%s: %s", video_dir, exc)


def schedule_compress(video_dir: str | None = None) -> None:
    """上传完成后调用：立即尝试压缩（拿不到锁/已有任务则静默跳过）

    多 worker 场景下由 flock 决定唯一执行者，不会被阻塞在请求线程上。
    ``video_dir`` 省略时处理默认目录（弃降现场视频）。
    """
    if not _enabled():
        return
    if _running.locked():
        return
    if video_dir:
        _schedule_dir(os.path.normpath(video_dir))
        return
    try:
        threading.Thread(
            target=_loop_once, daemon=True, name="qjgl-video-compress-now"
        ).start()
    except Exception as exc:  # 线程创建失败不影响上传结果
        logger.warning("qjgl_video_compress 调度失败: %s", exc)


def _loop_once() -> None:
    try:
        _process_pending()
    except Exception:
        logger.exception("qjgl_video_compress 单次任务异常")


def _worker_loop() -> None:
    interval = _int_env("SC_QJGL_VIDEO_COMPRESS_INTERVAL", 60)
    logger.info("qjgl_video_compress 后台线程启动，兜底扫描间隔 %d 秒", interval)
    while True:
        _loop_once()
        time.sleep(interval)


def start_compress_worker() -> None:
    """启动兜底压缩线程（模块顶层调用，兼容 gunicorn --preload）"""
    global _started
    with _start_lock:
        if _started:
            return
        _started = True
    if not _enabled():
        logger.info("qjgl_video_compress 已通过环境变量禁用")
        return
    try:
        os.nice(10)  # 降低本进程调度优先级，避免抢 API/OCR 的 CPU
    except (AttributeError, OSError):
        pass
    threading.Thread(
        target=_worker_loop, daemon=True, name="qjgl-video-compress"
    ).start()


if __name__ == "__main__":  # 手动跑存量转换：python -m app.services.sc.sc_qjgl.video_compress
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s"
    )
    _process_pending()
