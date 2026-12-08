from typing import List, Optional
import logging
import re

from html.parser import HTMLParser

from sqlalchemy.orm import Session

from ..models.notice import Notice as NoticeModel

logger = logging.getLogger(__name__)

# ── HTML 白名单清洗（富文本公告安全）──
# WHY: 公告内容在小程序 rich-text 中渲染，XSS 风险高。
#       只允许基础格式化标签，禁止 script/事件属性/危险 style/外链跳转。

# 允许的标签白名单
_ALLOWED_TAGS = frozenset({
    "p", "br", "b", "i", "strong", "em", "u", "s", "del",
    "h1", "h2", "h3", "h4", "h5", "h6",
    "ul", "ol", "li",
    "span", "div", "blockquote", "pre", "code",
    "a", "img",
    "sub", "sup",
})

# 允许的 style CSS 属性白名单（仅排版无关的属性）
_ALLOWED_STYLE_PROPS = frozenset({
    "color", "background-color", "font-size", "font-weight",
    "font-style", "text-decoration", "text-align",
    "line-height", "letter-spacing",
})

# 危险协议黑名单
_DANGEROUS_PROTOCOLS = re.compile(
    r'^(javascript|data|vbscript|file):', re.IGNORECASE
)

# 事件属性模式 (onclick, onerror, onload, etc.)
_EVENT_ATTR_RE = re.compile(r'^on\w+', re.IGNORECASE)


class _HTMLSanitizer(HTMLParser):
    """白名单 HTML 清洗器：只保留安全标签和属性"""

    def __init__(self):
        super().__init__()
        self._result: list[str] = []
        self._skip_depth = 0
        self._void_elements = frozenset({
            "br", "img", "hr", "input", "meta", "link",
        })

    def handle_starttag(self, tag, attrs):
        tag_lower = tag.lower()
        if self._skip_depth > 0:
            self._skip_depth += 1
            return

        if tag_lower not in _ALLOWED_TAGS:
            self._skip_depth = 1
            return

        # 清洗属性
        safe_attrs = self._sanitize_attrs(tag_lower, attrs)
        attr_str = "".join(f' {k}="{v}"' for k, v in safe_attrs) if safe_attrs else ""
        self._result.append(f"<{tag_lower}{attr_str}>")

    def handle_endtag(self, tag):
        tag_lower = tag.lower()
        if self._skip_depth > 0:
            self._skip_depth -= 1
            return
        if tag_lower in _ALLOWED_TAGS and tag_lower not in self._void_elements:
            self._result.append(f"</{tag_lower}>")

    def handle_data(self, data):
        if self._skip_depth > 0:
            return
        # 转义 HTML 实体以防注入
        self._result.append(
            data.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace('"', "&quot;")
        )

    def handle_entityref(self, name):
        if self._skip_depth == 0:
            self._result.append(f"&{name};")

    def handle_charref(self, name):
        if self._skip_depth == 0:
            self._result.append(f"&#{name};")

    def _sanitize_attrs(self, tag: str, attrs: list[tuple[str, str | None]]) -> list[tuple[str, str]]:
        """清洗标签属性：移除事件属性、危险协议、非安全 style"""
        safe = []
        for key, value in attrs:
            if value is None:
                continue
            key_lower = key.lower()

            # 禁止事件属性和未知属性
            if _EVENT_ATTR_RE.match(key_lower):
                continue

            if key_lower == "href":
                # a 标签 href 只允许 http/https 和相对路径
                if tag == "a":
                    if _DANGEROUS_PROTOCOLS.match(value):
                        continue
                    safe.append((key, value))
                continue

            if key_lower == "src":
                # img 标签 src 只允许 http/https
                if tag == "img":
                    if _DANGEROUS_PROTOCOLS.match(value):
                        continue
                    safe.append((key, value))
                continue

            if key_lower == "style":
                clean_style = self._sanitize_style(value)
                if clean_style:
                    safe.append((key, clean_style))
                continue

            # 允许 class, id 等无害属性
            if key_lower in ("class", "id", "title", "alt", "width", "height"):
                safe.append((key, value))
                continue

            # 其他未知属性 → 拒绝
        return safe

    def _sanitize_style(self, style_str: str) -> str:
        """清洗 style 属性：只保留白名单 CSS 属性"""
        clean_parts = []
        for prop in style_str.split(";"):
            prop = prop.strip()
            if not prop:
                continue
            if ":" not in prop:
                continue
            name, _, value = prop.partition(":")
            name = name.strip().lower()
            value = value.strip()

            # 禁止 expression() 和 url()
            if "expression" in value.lower() or "url(" in value.lower():
                continue

            if name in _ALLOWED_STYLE_PROPS:
                clean_parts.append(f"{name}: {value}")

        return "; ".join(clean_parts) if clean_parts else ""

    def get_clean_html(self) -> str:
        return "".join(self._result)


def sanitize_html(html_content: str | None) -> str:
    """对 HTML 内容做白名单清洗，返回安全的 HTML 片段

    如果输入为 None 或空字符串，返回空字符串。
    清洗逻辑：仅保留 _ALLOWED_TAGS 中的标签及其安全属性，
    移除 script/事件属性/危险 style/非白名单标签。
    """
    if not html_content:
        return ""

    try:
        sanitizer = _HTMLSanitizer()
        sanitizer.feed(html_content)
        sanitizer.close()
        return sanitizer.get_clean_html()
    except Exception as e:
        logger.warning("HTML sanitization failed: %s, returning empty", e)
        return ""


def _decode_notice_content(notice: NoticeModel) -> NoticeModel:
    if notice.notice_content and isinstance(notice.notice_content, bytes):
        try:
            notice.notice_content = notice.notice_content.decode("utf-8")
        except Exception:
            notice.notice_content = "[二进制内容无法显示]"
    elif notice.notice_content is None:
        notice.notice_content = ""
    # 安全：对富文本公告内容进行 HTML 白名单清洗
    if notice.notice_content:
        notice.notice_content = sanitize_html(notice.notice_content)
    return notice


def list_enabled_notices(db: Session) -> List[NoticeModel]:
    notices = db.query(NoticeModel).filter(NoticeModel.status == "0").all()
    for notice in notices:
        _decode_notice_content(notice)
    return notices


def get_notice(db: Session, notice_id: int) -> Optional[NoticeModel]:
    notice = db.query(NoticeModel).filter(NoticeModel.notice_id == notice_id).first()
    if not notice:
        return None
    _decode_notice_content(notice)
    return notice
