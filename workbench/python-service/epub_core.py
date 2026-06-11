"""EPUB 解析核心 — 来自 epub-reader-python，供 FastAPI 服务使用。"""
from __future__ import annotations

import base64
import html as html_module
import os
import posixpath
import re
import zipfile
from dataclasses import dataclass
from html.parser import HTMLParser
from urllib.parse import unquote
from xml.etree import ElementTree as ET

BLOCK_TAGS = {
    "address", "article", "aside", "blockquote", "body", "br", "dd", "div", "dl", "dt",
    "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr",
    "li", "nav", "ol", "p", "pre", "section", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
}
HIDDEN_TAGS = {"head", "script", "style", "title", "meta", "link"}
IMAGE_TYPES = {".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp"}
MIME_MAP = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".webp": "image/webp",
}


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower()


def decode_bytes(data: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "utf-16", "gb18030", "latin-1"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def clean_text(value: str) -> str:
    return re.sub(r"\s+", " ", html_module.unescape(value or "")).strip()


def join_epub_path(base_dir: str, href: str) -> str:
    href = unquote((href or "").split("#", 1)[0])
    path = posixpath.normpath(posixpath.join(base_dir, href))
    return path.lstrip("/")


def path_key(path: str) -> str:
    return unquote((path or "").split("#", 1)[0]).lower()


def child_text(element, target_name: str) -> str:
    for child in element.iter():
        if local_name(child.tag) == target_name:
            text = clean_text("".join(child.itertext()))
            if text:
                return text
    return ""


@dataclass
class ManifestItem:
    item_id: str
    href: str
    media_type: str
    properties: str


@dataclass
class Chapter:
    label: str
    path: str


class EpubBook:
    def __init__(self, file_path, archive, title, creator, chapters):
        self.file_path = file_path
        self.archive = archive
        self.title = title
        self.creator = creator
        self.chapters = chapters

    @classmethod
    def open(cls, file_path: str) -> "EpubBook":
        archive = zipfile.ZipFile(file_path)
        try:
            container = ET.fromstring(archive.read("META-INF/container.xml"))
            rootfile = None
            for element in container.iter():
                if local_name(element.tag) == "rootfile":
                    rootfile = element.attrib.get("full-path")
                    break
            if not rootfile:
                raise ValueError("EPUB 缺少 rootfile 信息。")

            opf_dir = posixpath.dirname(rootfile)
            opf_root = ET.fromstring(archive.read(rootfile))
            title, creator = cls._read_metadata(opf_root)
            manifest = cls._read_manifest(opf_root)
            spine_ids, toc_id = cls._read_spine(opf_root)
            toc_labels = cls._read_toc_labels(archive, manifest, opf_dir, toc_id)

            chapters: list[Chapter] = []
            for item_id in spine_ids:
                item = manifest.get(item_id)
                if not item:
                    continue
                base_type = (item.media_type or "").split(";", 1)[0].strip().lower()
                href_lower = (item.href or "").lower().split("#", 1)[0]
                html_ext = href_lower.endswith((".xhtml", ".html", ".htm"))
                if base_type not in {"application/xhtml+xml", "text/html"} and not (
                    base_type == "application/xml" and html_ext
                ) and not html_ext:
                    continue
                full_path = join_epub_path(opf_dir, item.href)
                label = toc_labels.get(path_key(full_path)) or f"第 {len(chapters) + 1} 章"
                chapters.append(Chapter(label=label, path=full_path))

            if not chapters:
                raise ValueError("没有找到可阅读的章节。")

            if not title:
                title = os.path.splitext(os.path.basename(file_path))[0]

            return cls(file_path, archive, title, creator, chapters)
        except Exception:
            archive.close()
            raise

    @staticmethod
    def _read_metadata(opf_root):
        title = ""
        creator = ""
        for element in opf_root.iter():
            name = local_name(element.tag)
            if name == "title" and not title:
                title = clean_text("".join(element.itertext()))
            elif name == "creator" and not creator:
                creator = clean_text("".join(element.itertext()))
        return title, creator

    @staticmethod
    def _read_manifest(opf_root):
        manifest = {}
        for element in opf_root.iter():
            if local_name(element.tag) != "item":
                continue
            item_id = element.attrib.get("id", "")
            if not item_id:
                continue
            manifest[item_id] = ManifestItem(
                item_id=item_id,
                href=element.attrib.get("href", ""),
                media_type=element.attrib.get("media-type", ""),
                properties=element.attrib.get("properties", ""),
            )
        return manifest

    @staticmethod
    def _read_spine(opf_root):
        spine_ids = []
        toc_id = ""
        for element in opf_root.iter():
            if local_name(element.tag) != "spine":
                continue
            toc_id = element.attrib.get("toc", "")
            for child in element:
                if local_name(child.tag) == "itemref":
                    item_id = child.attrib.get("idref")
                    if item_id:
                        spine_ids.append(item_id)
            break
        return spine_ids, toc_id

    @classmethod
    def _read_toc_labels(cls, archive, manifest, opf_dir, toc_id):
        labels = {}
        nav_item = next((item for item in manifest.values() if "nav" in item.properties.split()), None)
        if nav_item:
            labels.update(cls._read_epub3_nav(archive, opf_dir, nav_item.href))
        if not labels:
            ncx_item = manifest.get(toc_id) or next(
                (item for item in manifest.values() if item.media_type == "application/x-dtbncx+xml"),
                None,
            )
            if ncx_item:
                labels.update(cls._read_epub2_ncx(archive, opf_dir, ncx_item.href))
        return labels

    @staticmethod
    def _read_epub3_nav(archive, opf_dir, href):
        nav_path = join_epub_path(opf_dir, href)
        nav_dir = posixpath.dirname(nav_path)
        root = ET.fromstring(archive.read(nav_path))
        navs = [element for element in root.iter() if local_name(element.tag) == "nav"]
        selected = navs[0] if navs else root
        for nav in navs:
            attr_values = " ".join(nav.attrib.values()).lower()
            if "toc" in attr_values:
                selected = nav
                break
        labels = {}
        for element in selected.iter():
            if local_name(element.tag) not in {"a", "span"}:
                continue
            href_value = element.attrib.get("href")
            if not href_value:
                continue
            label = clean_text("".join(element.itertext()))
            if label:
                labels[path_key(join_epub_path(nav_dir, href_value))] = label
        return labels

    @staticmethod
    def _read_epub2_ncx(archive, opf_dir, href):
        ncx_path = join_epub_path(opf_dir, href)
        ncx_dir = posixpath.dirname(ncx_path)
        root = ET.fromstring(archive.read(ncx_path))
        labels = {}
        for nav_point in root.iter():
            if local_name(nav_point.tag) != "navpoint":
                continue
            label = child_text(nav_point, "text")
            src = ""
            for child in nav_point.iter():
                if local_name(child.tag) == "content":
                    src = child.attrib.get("src", "")
                    break
            if label and src:
                labels[path_key(join_epub_path(ncx_dir, src))] = label
        return labels

    def read_text_file(self, internal_path: str) -> str:
        return decode_bytes(self.archive.read(internal_path))

    def read_binary_file(self, internal_path: str) -> bytes:
        return self.archive.read(internal_path)

    def close(self):
        self.archive.close()


class ChapterParser(HTMLParser):
    def __init__(self, base_dir: str):
        super().__init__(convert_charrefs=True)
        self.base_dir = base_dir
        self.hidden_depth = 0
        self.current_heading = None
        self.segments: list[tuple[str, str, str | None]] = []

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        attrs = dict(attrs)
        if tag in HIDDEN_TAGS:
            self.hidden_depth += 1
            return
        if self.hidden_depth:
            return
        if tag in BLOCK_TAGS:
            self._newline()
        if tag in {"h1", "h2", "h3"}:
            self.current_heading = tag
        if tag == "img":
            src = attrs.get("src") or attrs.get("data-src")
            if src:
                self._newline()
                self.segments.append(("image", join_epub_path(self.base_dir, src), None))
                self._newline()

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in HIDDEN_TAGS:
            self.hidden_depth = max(0, self.hidden_depth - 1)
            return
        if self.hidden_depth:
            return
        if tag in {"h1", "h2", "h3"}:
            self.current_heading = None
            self._newline()
        if tag in BLOCK_TAGS:
            self._newline()

    def handle_data(self, data):
        if self.hidden_depth:
            return
        text = re.sub(r"\s+", " ", data)
        if text.strip():
            self.segments.append(("text", text, self.current_heading))

    def _newline(self):
        if not self.segments or self.segments[-1][0] != "newline":
            self.segments.append(("newline", "\n", None))


def segments_to_html(book: EpubBook, segments) -> str:
    parts = ['<div class="epub-native-chapter">']
    for kind, value, tag in segments:
        if kind == "newline":
            parts.append("<br />")
        elif kind == "text":
            elem = tag if tag in {"h1", "h2", "h3"} else "p"
            parts.append(f'<{elem} class="epub-native-{elem}">{html_module.escape(value)}</{elem}>')
        elif kind == "image":
            ext = posixpath.splitext(value)[1].lower()
            if ext not in IMAGE_TYPES:
                continue
            try:
                data = book.read_binary_file(value)
                mime = MIME_MAP.get(ext, "application/octet-stream")
                b64 = base64.b64encode(data).decode("ascii")
                parts.append(f'<img class="epub-native-img" src="data:{mime};base64,{b64}" alt="" />')
            except Exception:
                parts.append(f'<p class="office-warning">[图片无法显示：{html_module.escape(value)}]</p>')
    parts.append("</div>")
    return "".join(parts)


def render_chapter_html(book: EpubBook, chapter_index: int) -> str:
    chapter = book.chapters[chapter_index]
    base_dir = posixpath.dirname(chapter.path)
    raw_html = book.read_text_file(chapter.path)
    parser = ChapterParser(base_dir)
    parser.feed(raw_html)
    return segments_to_html(book, parser.segments)
