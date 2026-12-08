from pathlib import Path
from numbers import Real
import logging
import os
import re
import time
import warnings

# OCR 诊断日志（写入 backend/logs/ocr.log，生产可关闭）
_ocr_log = logging.getLogger("app.ocr")

os.environ.setdefault("FLAGS_use_mkldnn", "0")
os.environ.setdefault("PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT", "0")
# PaddleOCR 模型存放路径：统一放在 tools/PaddlePaddle 下
# PaddleOCR v3 通过 PADDLEX_HOME 控制（模型子目录在 official_models/ 下）
_HERE = os.path.dirname(os.path.abspath(__file__))          # .../ai
_BACKEND = os.path.dirname(os.path.dirname(os.path.dirname(_HERE)))  # backend/
os.environ.setdefault("PADDLEX_HOME", os.path.join(_BACKEND, "tools", "PaddlePaddle"))
warnings.filterwarnings("ignore", message="No ccache found.*")

import cv2

# ── 文件类型判定（OCR 只识别图片；视频等其它文件不参与识别）──
# 可交给 PaddleOCR 推理的图片扩展名（与 PPOCRv5OCR.IMAGE_EXTS 保持一致）
OCR_IMAGE_EXTS = frozenset({".png", ".jpg", ".jpeg", ".bmp", ".webp"})
# 明确「不参与识别」的视频扩展名；只用于把非图片细分为「视频」与「其它」
OCR_VIDEO_EXTS = frozenset({
    ".mp4", ".m4v", ".mov", ".avi", ".mkv", ".webm",
    ".wmv", ".flv", ".3gp", ".mpg", ".mpeg", ".ts",
})
# HEIC/HEIF 与 MP4 同属 ISO-BMFF（都含 ftyp 盒子），必须按 brand 区分
_HEIF_BRANDS = frozenset({
    b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis",
    b"heif", b"mif1", b"msf1", b"avif",
})
# 常见图片魔数（JPEG/PNG/GIF/BMP/TIFF）
_IMAGE_MAGIC = (
    b"\xff\xd8\xff",
    b"\x89PNG\r\n\x1a\n",
    b"GIF87a",
    b"GIF89a",
    b"BM",
    b"II*\x00",
    b"MM\x00*",
)


def _read_head(path, size: int = 16) -> bytes:
    """读取文件头；读取失败返回空 bytes，交给扩展名兜底"""
    try:
        with open(path, "rb") as fp:
            return fp.read(size)
    except OSError:
        return b""


def detect_media_kind(path) -> str:
    """判定文件实际媒体类型：'image' / 'video' / 'other'

    以**文件头魔数**为准（扩展名可能被改错，例如 iPhone 的 HEIC 会以 .jpg
    落盘）；魔数无法识别时才退回扩展名判断。
    """
    head = _read_head(path)
    if head.startswith(_IMAGE_MAGIC):
        return "image"
    if head.startswith(b"RIFF"):
        if head[8:12] == b"WEBP":
            return "image"
        if head[8:12] == b"AVI ":
            return "video"
    # Matroska/WebM、FLV、MPEG-PS / MPEG-1
    if head.startswith((b"\x1aE\xdf\xa3", b"FLV", b"\x00\x00\x01\xba", b"\x00\x00\x01\xb3")):
        return "video"
    if head[4:8] == b"ftyp":
        return "image" if head[8:12] in _HEIF_BRANDS else "video"

    ext = os.path.splitext(str(path))[1].lower()
    if ext in OCR_IMAGE_EXTS:
        return "image"
    if ext in OCR_VIDEO_EXTS:
        return "video"
    return "other"


def is_image_file(path) -> bool:
    """是否可参与 OCR 的图片文件（视频一律 False）"""
    return detect_media_kind(path) == "image"


def is_video_file(path) -> bool:
    return detect_media_kind(path) == "video"


class PPOCRv5OCR:
    IMAGE_EXTS = OCR_IMAGE_EXTS
    VIDEO_EXTS = OCR_VIDEO_EXTS

    TITLE = "话费账单"
    CYCLE = "账单周期"
    LOGIN = "登录号"
    # 登录号仅作诊断信息，不计分也不罚分。
    # WHY (2026-09-23): 生产账单页面对号码打码（如 191****6218），OCR 无法还原完整号码，
    #   命中率 0/14462。保留罚分等于对每张真实账单无差别扣 10 分，使合格线更加不可达。
    LOGIN_PENALTY = 0.0
    # 标题权重：识别到「话费账单」是判定为账单的硬门槛，占总分 40%
    TITLE_WEIGHT = 40.0
    VIDEO_BASE_SCORE = 70.0
    ERROR_MESSAGES = {
        "LOGIN_PHONE_INCONSISTENT": "当前视频中登录号不一致，请重新上传",
    }

    # 图片账单计分字段（本表权重之和 + TITLE_WEIGHT = 100）
    # WHY (2026-09-23): 移除「智能组网」「泛智能终端」——中国移动 APP 话费账单页
    #   不含这两个字段，共 25 分实际不可达，导致任何真实账单都够不到合格线。
    #   权重按真实必现字段重新分配：标题 40 + 手机号 30 + 宽带账号 30 = 100。
    FIELD_RULES = [
        ("手机号", ("手机号",), 30.0),
        ("宽带账号", ("宽带帐号", "宽带账号"), 30.0),
    ]
    VIDEO_RULES = [
        ("登录号", ("手机号", "登录号"), 10.0),
        ("宽带账号", ("宽带帐号", "宽带账号"), 20.0 / 3),
        ("智能组网", ("智能组网",), 20.0 / 3),
        ("泛智能终端", ("泛智能终端",), 20.0 / 3),
    ]
    CONF_RULES = [
        (0.95, 1.01, 1.00, "95-100"),
        (0.90, 0.95, 0.95, "90-95"),
        (0.80, 0.90, 0.85, "80-90"),
        (0.70, 0.80, 0.75, "70-80"),
    ]

    def __init__(self, keywords=None, device="cpu", output_dir="output/ocr_simple", ocr=None):
        self.device = device
        self.output_dir = Path(output_dir)
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.keywords = keywords or [
            self.TITLE,
            self.CYCLE,
            self.LOGIN,
            "手机号",
            "宽带帐号",
            "宽带账号",
            "智能组网",
            "泛智能终端",
        ]
        self.ocr = ocr or self._create_ocr()

    def _create_ocr(self):
        from paddleocr import PaddleOCR

        return PaddleOCR(
            text_detection_model_name="PP-OCRv5_mobile_det",
            text_recognition_model_name="PP-OCRv5_mobile_rec",
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            use_textline_orientation=False,
            device=self.device,
        )

    def recognize(self, file_path):
        path = Path(file_path)
        if not path.exists():
            raise FileNotFoundError(f"文件不存在：{path}")

        suffix = path.suffix.lower()
        if suffix in self.IMAGE_EXTS:
            return self.recognize_image(path)
        if suffix in self.VIDEO_EXTS:
            return self.recognize_video(path)
        raise ValueError(f"不支持的文件类型：{suffix}")

    def audit(self, file_path, pass_score=80, interval_sec=1, max_frames=20):
        path = Path(file_path)
        if not path.exists():
            raise FileNotFoundError(f"文件不存在：{path}")

        suffix = path.suffix.lower()
        if suffix in self.IMAGE_EXTS:
            rows = self.recognize_image(path)
            detail = self.evaluate_phone_bill(rows)
            result = self._audit_result(path, "image", detail["total_score"], pass_score, detail)
        elif suffix in self.VIDEO_EXTS:
            detail = self.audit_video(path, interval_sec=interval_sec, max_frames=max_frames)
            result = self._audit_result(path, "video", detail["average_score"], pass_score, detail)
        else:
            raise ValueError(f"不支持的文件类型：{suffix}")

        self._print_audit_result(result)
        return result

    def recognize_image(self, image_path):
        start = time.time()
        results = self.ocr.predict(str(image_path))
        _ocr_log.info("识别图片 %s 耗时: %.3f 秒", image_path, time.time() - start)

        rows = self._collect_rows(image_path, results)
        report = self.evaluate_phone_bill(rows)
        if report["is_phone_bill"]:
            self._print_bill_report(report)
        return rows

    def predict_texts(self, image_path):
        """对图片做一次 OCR 推理，返回【全部】文本项（含文本框，不做关键词过滤）。

        WHY (2026-09-23): 审核需要核对表单填写的姓名/手机号是否出现在图中，而姓名
        文本（如「高**」）不含任何账单关键词，会被 _collect_rows 直接丢弃，因此必须
        保留原始文本。同时与 filter_bill_rows 分工：一次推理即可同时得到原始文本与
        账单行，避免为取原始文本而重复推理（单次推理约 10 秒）。

        返回: [{"text": str, "confidence": float, "box": list|None}, ...]
        """
        # 防御性校验：OCR 只识别图片，视频等非图片文件不参与识别
        if not is_image_file(image_path):
            raise ValueError(f"OCR 仅支持图片，已跳过非图片文件：{image_path}")

        start = time.time()
        results = self.ocr.predict(str(image_path))
        _ocr_log.info("识别图片 %s 耗时: %.3f 秒", image_path, time.time() - start)

        items = []
        for result in results:
            data = result.json.get("res", {})
            boxes = data.get("rec_boxes")
            if boxes is None:
                boxes = data.get("rec_polys")
            boxes = boxes if boxes is not None else []

            for i, (text, score) in enumerate(zip(data.get("rec_texts", []), data.get("rec_scores", []))):
                box = self._to_list(boxes[i]) if i < len(boxes) else None
                items.append({"text": str(text), "confidence": float(score), "box": box})

            result.save_to_img(str(self.output_dir))
            result.save_to_json(str(self.output_dir))

        return items

    def filter_bill_rows(self, items):
        """从 predict_texts 的原始文本项中筛出含账单关键词的行。

        与 _collect_rows 的过滤口径保持一致，只是数据源换成已完成的推理结果，
        以便与原始文本共用同一次 OCR。
        """
        rows = []
        for item in items:
            text = item.get("text", "")
            if not any(self._has_keyword(text, keyword) for keyword in self.keywords):
                continue
            box = item.get("box")
            rows.append((text, item["confidence"]) if box is None else (text, item["confidence"], box))
        return rows

    def recognize_video(self, video_path, interval_sec=1, max_frames=20):
        return self._read_video(video_path, interval_sec, max_frames, audit=False)

    def audit_video(self, video_path, interval_sec=1, max_frames=20):
        return self._read_video(video_path, interval_sec, max_frames, audit=True)

    def _read_video(self, video_path, interval_sec, max_frames, audit):
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            cap.release()
            raise RuntimeError(f"无法打开视频文件：{video_path}")

        fps = cap.get(cv2.CAP_PROP_FPS) or 30
        step = max(1, int(fps * interval_sec))
        frames = []
        frame_index = used = 0

        while used < max_frames:
            ok, frame = cap.read()
            if not ok:
                break

            if frame_index % step == 0:
                frame_path = self.output_dir / f"frame_{frame_index}.jpg"
                cv2.imwrite(str(frame_path), frame)
                rows = self.recognize_image(frame_path)

                if audit:
                    frames.append({
                        "frame_no": used + 1,
                        "frame_index": frame_index,
                        "frame_path": str(frame_path),
                        "rows": rows,
                        "details": self.extract_bill_details(rows),
                        "report": self.evaluate_phone_bill(rows),
                    })
                else:
                    frames.append(rows)
                used += 1

            frame_index += 1

        cap.release()
        if not audit:
            return frames

        result = self.score_video_frames(frames)
        for frame in result["frames"]:
            self._print_frame_audit(frame)
        self._print_video_score(result)
        return result

    def _collect_rows(self, title, results):
        _ocr_log.info("===== %s =====", title)
        rows = []

        for result in results:
            data = result.json.get("res", {})
            boxes = data.get("rec_boxes")
            if boxes is None:
                boxes = data.get("rec_polys")
            boxes = boxes if boxes is not None else []

            for i, (text, score) in enumerate(zip(data.get("rec_texts", []), data.get("rec_scores", []))):
                if not any(self._has_keyword(text, keyword) for keyword in self.keywords):
                    continue
                box = self._to_list(boxes[i]) if i < len(boxes) else None
                row = (text, float(score), box) if box is not None else (text, float(score))
                rows.append(row)
                _ocr_log.info("%s  置信度: %.3f", text, float(score))

            result.save_to_img(str(self.output_dir))
            result.save_to_json(str(self.output_dir))

        if not rows:
            _ocr_log.info("未识别到包含字段：%s", self.keywords)
        return rows

    def evaluate_phone_bill(self, rows):
        title = self._best(rows, (self.TITLE,))
        empty_fields = {name: self._score(None, weight, []) for name, _, weight in self.FIELD_RULES}
        if not title:
            return {
                "is_phone_bill": False,
                "total_score": 0,
                "title": self._score(None, self.TITLE_WEIGHT),
                "fields": empty_fields,
                "login_phone": self._login_report([]),
            }

        login_matches = self._login_matches(rows)
        login_row, login_source = self._best_login(login_matches)
        fields = {}

        for name, aliases, weight in self.FIELD_RULES:
            matches = self._matches(rows, aliases)
            best = login_row if name == "手机号" and login_row else self._best_match(matches)
            fields[name] = self._score(best, weight, matches)

        title_score = self._score(title, self.TITLE_WEIGHT)
        login_report = self._login_report(login_matches, login_row, login_source)
        total = title_score["score"] + sum(item["score"] for item in fields.values()) - login_report["penalty"]

        return {
            "is_phone_bill": True,
            "total_score": round(min(100.0, max(0.0, total)), 2),
            "title": title_score,
            "fields": fields,
            "login_phone": login_report,
        }

    def score_video_frames(self, frames):
        is_bill_video = any(self._best(frame.get("rows", []), (self.TITLE,)) for frame in frames[:2])
        scored = []

        for frame in frames:
            item = dict(frame)
            item["video_score"] = self._score_video_frame(frame.get("rows", []), is_bill_video)
            scored.append(item)

        average = sum(item["video_score"]["total_score"] for item in scored) / len(scored) if scored else 0.0
        return {"is_bill_video": is_bill_video, "average_score": round(average, 2), "frames": scored}

    def _score_video_frame(self, rows, is_bill_video):
        if not is_bill_video:
            return {
                "total_score": 0.0,
                "base_score": 0.0,
                "items": {name: self._score(None, weight, []) for name, _, weight in self.VIDEO_RULES},
            }

        total = self.VIDEO_BASE_SCORE
        items = {}

        for name, aliases, weight in self.VIDEO_RULES:
            if name == self.LOGIN:
                login_matches = self._login_matches(rows)
                best, _ = self._best_login(login_matches)
                item = self._score(best, weight)
                item["matches"] = [
                    {**self._match_info(row, weight), "source": source}
                    for _, row, source in login_matches
                ]
            else:
                matches = self._matches(rows, aliases)
                item = self._score(self._best_match(matches), weight, matches)

            items[name] = item
            total += weight * item["confidence_weight"]

        return {"total_score": round(min(100.0, total), 2), "base_score": self.VIDEO_BASE_SCORE, "items": items}

    def extract_bill_details(self, rows):
        items = [
            {"index": i, "text": self._text(row), "confidence": round(self._confidence(row), 3)}
            for i, row in enumerate(rows)
        ]
        cycles = [item for item in items if self.CYCLE in item["text"]]
        phones = [item for item in items if "手机号" in item["text"]]

        return {
            "bill_cycles": cycles,
            "phones": phones,
            "login_phones": [
                {"index": index, "text": self._text(row), "confidence": round(self._confidence(row), 3), "source": source}
                for index, row, source in self._login_matches(rows)
            ],
            "marked_login_phones": [item for item in phones if self.LOGIN in item["text"]],
            "cycle_first_phones": [phone for phone in (self._first_phone_after(cycle, items) for cycle in cycles) if phone],
            "broadband_accounts": [item for item in items if "宽带帐号" in item["text"] or "宽带账号" in item["text"]],
            "smart_networks": [item for item in items if "智能组网" in item["text"]],
            "smart_terminals": [item for item in items if "泛智能终端" in item["text"]],
        }

    def _login_matches(self, rows):
        matches = [
            (i, row, "同一行登录号")
            for i, row in enumerate(rows)
            if "手机号" in self._text(row) and self.LOGIN in self._text(row)
        ]

        for login_index, login_row in enumerate(rows):
            if not self._is_login_label(self._text(login_row)):
                continue
            phone = self._phone_near_login(rows, login_index, login_row)
            if phone:
                matches.append(phone)

        return matches

    def _phone_near_login(self, rows, login_index, login_row):
        phones = [(i, row) for i, row in enumerate(rows) if "手机号" in self._text(row)]
        candidates = []

        for phone_index, phone in phones:
            distance = self._right_distance(phone, login_row)
            if distance is not None:
                candidates.append((distance, -self._confidence(phone), phone_index, phone))

        if candidates:
            _, _, phone_index, phone = min(candidates, key=lambda item: (item[0], item[1]))
            return phone_index, phone, "右侧登录号"

        if self._rect(self._box(login_row)) and any(self._rect(self._box(phone)) for _, phone in phones):
            return None

        previous = [(i, row) for i, row in phones if i < login_index]
        if previous:
            phone_index, phone = previous[-1]
            return phone_index, phone, "上一条手机号"
        return None

    def _right_distance(self, phone, login_row):
        phone_rect = self._rect(self._box(phone))
        login_rect = self._rect(self._box(login_row))
        if not phone_rect or not login_rect:
            return None

        px1, py1, px2, py2 = phone_rect
        lx1, ly1, lx2, ly2 = login_rect
        overlap = max(0, min(py2, ly2) - max(py1, ly1))
        min_height = max(1, min(py2 - py1, ly2 - ly1))
        return max(0, lx1 - px2) if lx1 >= px2 - 5 and overlap / min_height >= 0.4 else None

    def _score(self, row, weight, matches=None):
        if not row:
            item = {
                "matched": False,
                "score": 0.0,
                "weight": weight,
                "best_text": "",
                "confidence": 0.0,
                "confidence_weight": 0.0,
                "confidence_level": "未命中",
            }
        else:
            confidence = self._confidence(row)
            confidence_weight, level = self._confidence_info(confidence)
            item = {
                "matched": True,
                "score": round(weight * confidence_weight, 2),
                "weight": weight,
                "best_text": self._text(row),
                "confidence": round(confidence, 3),
                "confidence_weight": confidence_weight,
                "confidence_level": level,
            }

        if matches is not None:
            item["matches"] = [self._match_info(row, weight) for row in matches]
        return item

    def _login_report(self, login_matches, best=None, source=""):
        best = best or (self._best_login(login_matches)[0] if login_matches else None)
        return {
            "matched": best is not None,
            "best_text": self._text(best) if best else "",
            "confidence": round(self._confidence(best), 3) if best else 0.0,
            "penalty": 0 if best else self.LOGIN_PENALTY,
            "source": source,
            "matches": [
                {"text": self._text(row), "confidence": round(self._confidence(row), 3), "source": item_source}
                for _, row, item_source in login_matches
            ],
        }

    def _match_info(self, row, weight):
        confidence = self._confidence(row)
        confidence_weight, level = self._confidence_info(confidence)
        return {
            "text": self._text(row),
            "confidence": round(confidence, 3),
            "confidence_weight": confidence_weight,
            "confidence_level": level,
            "score_if_used": round(weight * confidence_weight, 2),
        }

    def _first_phone_after(self, cycle, items):
        for item in items:
            if item["index"] > cycle["index"] and "手机号" in item["text"]:
                return {**item, "bill_cycle": cycle["text"], "source": "账单周期后第一个手机号"}
        return None

    def _has_keyword(self, text, keyword):
        if keyword == self.LOGIN:
            return self._is_login_label(text) or ("手机号" in text and self.LOGIN in text)
        return keyword in text

    def _is_login_label(self, text):
        return text.strip().strip(":： ") == self.LOGIN

    def _matches(self, rows, aliases):
        return [row for row in rows if any(alias in self._text(row) for alias in aliases)]

    def _best(self, rows, aliases):
        return self._best_match(self._matches(rows, aliases))

    def _best_match(self, rows):
        return max(rows, key=lambda row: (self.confidence_weight(self._confidence(row)), self._confidence(row)), default=None)

    def _best_login(self, login_matches):
        if not login_matches:
            return None, ""
        _, row, source = max(login_matches, key=lambda item: (self.confidence_weight(self._confidence(item[1])), self._confidence(item[1])))
        return row, source

    def _text(self, row):
        return row.get("text", "") if isinstance(row, dict) else row[0]

    def _confidence(self, row):
        return float(row.get("confidence", 0.0)) if isinstance(row, dict) else float(row[1])

    def _box(self, row):
        if isinstance(row, dict):
            return row.get("box")
        return row[2] if len(row) > 2 else None

    def _rect(self, box):
        box = self._to_list(box)
        if not box:
            return None

        if len(box) == 4 and all(isinstance(value, Real) for value in box):
            x1, y1, x2, y2 = box
            return float(x1), float(y1), float(x2), float(y2)

        points = box[0] if len(box) == 1 and isinstance(box[0], (list, tuple)) else box
        xs = [float(point[0]) for point in points if isinstance(point, (list, tuple)) and len(point) >= 2]
        ys = [float(point[1]) for point in points if isinstance(point, (list, tuple)) and len(point) >= 2]
        return (min(xs), min(ys), max(xs), max(ys)) if xs and ys else None

    def _to_list(self, value):
        return value.tolist() if hasattr(value, "tolist") else value

    def _confidence_info(self, confidence):
        for low, high, weight, label in self.CONF_RULES:
            if low <= float(confidence) < high:
                return weight, label
        return 0.0, "低于70"

    def confidence_weight(self, confidence):
        return self._confidence_info(confidence)[0]

    def confidence_level(self, confidence):
        return self._confidence_info(confidence)[1]

    def _print_bill_report(self, report):
        _ocr_log.info("===== 话费账单评估 =====")
        _ocr_log.info("总分: %.2f/100", report["total_score"])
        self._print_score("标题", report["title"])
        for name, item in report["fields"].items():
            self._print_score(name, item)

        login = report["login_phone"]
        if not login["matched"]:
            _ocr_log.info("登录号: 未命中，扣 %.0f 分", login["penalty"])
            return

        _ocr_log.info("登录号: 已命中")
        for match in login["matches"]:
            used = "，计分项" if match["text"] == login["best_text"] else ""
            _ocr_log.info("  - %s  置信度 %.3f, 来源 %s%s", match["text"], match["confidence"], match["source"], used)

    def _print_score(self, name, item):
        if not item["matched"]:
            _ocr_log.info("%s: 0.00/%.1f (未命中)", name, item["weight"])
            return

        if item.get("matches"):
            _ocr_log.info("%s: %.2f/%.1f", name, item["score"], item["weight"])
            for match in item["matches"]:
                used = "，计分项" if match["text"] == item["best_text"] else ""
                _ocr_log.info(
                    "  - %s  置信度 %.3f, 区间 %s, 权重 %.2f%s",
                    match["text"], match["confidence"], match["confidence_level"], match["confidence_weight"], used,
                )
            return

        _ocr_log.info(
            "%s: %.2f/%.1f (%s, 置信度 %.3f, 区间 %s, 权重 %.2f)",
            name, item["score"], item["weight"],
            item["best_text"], item["confidence"], item["confidence_level"], item["confidence_weight"],
        )

    def _print_frame_audit(self, frame):
        _ocr_log.info("===== 第%d帧，原始帧号 %d：%s =====", frame["frame_no"], frame["frame_index"], frame["frame_path"])
        score = frame["video_score"]
        _ocr_log.info("本帧分数: %.2f/100 (基础分 %.1f)", score["total_score"], score["base_score"])
        self._print_video_items(score["items"])
        self._print_bill_details(frame["details"])

    def _print_video_items(self, items):
        _ocr_log.info("评分字段明细:")
        for name, item in items.items():
            if not item["matches"]:
                _ocr_log.info("  %s: 未命中", name)
                continue
            for match in item["matches"]:
                source = f" 来源: {match['source']}" if match.get("source") else ""
                _ocr_log.info(
                    "  %s: %s  置信度: %.3f 区间 %s 权重 %.2f%s",
                    name, match["text"], match["confidence"], match["confidence_level"], match["confidence_weight"], source,
                )

    def _print_bill_details(self, details):
        groups = [
            ("账单周期", details["bill_cycles"]),
            ("周期后第一个手机号", details["cycle_first_phones"]),
            ("登录号手机号", details["login_phones"]),
            ("所有手机号", details["phones"]),
            ("宽带账号", details["broadband_accounts"]),
            ("智能组网", details["smart_networks"]),
            ("泛智能终端", details["smart_terminals"]),
        ]
        for name, items in groups:
            self._print_detail_group(name, items)

    def _print_detail_group(self, name, items):
        if not items:
            _ocr_log.info("%s: 未命中", name)
            return
        for item in items:
            cycle = f"，账单周期: {item['bill_cycle']}" if "bill_cycle" in item else ""
            source = f"，来源: {item['source']}" if "source" in item else ""
            _ocr_log.info("%s: %s  置信度: %.3f%s%s", name, item["text"], item["confidence"], cycle, source)

    def _print_video_score(self, result):
        _ocr_log.info("===== 视频审核总分 =====")
        _ocr_log.info("账单模式: %s", "是" if result["is_bill_video"] else "否")
        _ocr_log.info("平均分: %.2f/100", result["average_score"])

    def _audit_result(self, path, file_type, score, pass_score, detail):
        score = round(float(score), 2)
        pass_score = float(pass_score)
        errors = self._audit_errors(file_type, detail)
        return {
            "file_path": str(path),
            "file_type": file_type,
            "score": score,
            "pass_score": pass_score,
            "passed": not errors and score >= pass_score,
            "errors": errors,
            "detail": detail,
        }

    def _audit_errors(self, file_type, detail):
        errors = []
        if file_type == "video" and self._video_login_inconsistent(detail):
            errors.append(self._error("LOGIN_PHONE_INCONSISTENT"))
        return errors

    def _error(self, code):
        return {"code": code, "message": self.ERROR_MESSAGES[code]}

    def _video_login_inconsistent(self, detail):
        phones = []
        for frame in detail.get("frames", []):
            login = frame.get("details", {}).get("login_phones", [])
            phones.extend(self._normalize_phone(item["text"]) for item in login)
        phones = [phone for phone in phones if phone]
        return len(set(phones)) > 1

    def _normalize_phone(self, text):
        match = re.search(r"手机号[:：]?\s*([0-9*]+)", text)
        return match.group(1) if match else ""

    def _print_audit_result(self, result):
        _ocr_log.info("===== 最终审核结果 =====")
        _ocr_log.info("审核分数: %.2f/100", result["score"])
        _ocr_log.info("合格线: %.2f", result["pass_score"])
        _ocr_log.info("审核结果: %s", "合格" if result["passed"] else "不合格")
        for error in result["errors"]:
            _ocr_log.info("错误: %s", error["message"])


if __name__ == "__main__":
    ocr = PPOCRv5OCR()
    result = ocr.audit(r"E:\Item\Kun-master\three_images_5s.mp4", pass_score=80, interval_sec=2, max_frames=3)
    logging.getLogger("app.ocr").info("%s %s", result["score"], result["passed"])
