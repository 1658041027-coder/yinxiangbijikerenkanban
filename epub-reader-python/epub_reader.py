import html
import hashlib
import json
import os
import posixpath
import queue
import re
import shutil
import struct
import sys
import tkinter as tk
import tempfile
import threading
import time
import zipfile
from dataclasses import dataclass
from html.parser import HTMLParser
from io import BytesIO
from tkinter import filedialog, messagebox, ttk
from urllib.parse import unquote
from xml.etree import ElementTree as ET

import mobi
import openpyxl
import xlrd
from mobi.mobi_header import MobiHeader
from mobi.mobi_sectioner import Sectionizer
from PIL import Image, ImageTk


BLOCK_TAGS = {
    "address",
    "article",
    "aside",
    "blockquote",
    "body",
    "br",
    "dd",
    "div",
    "dl",
    "dt",
    "figcaption",
    "figure",
    "footer",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "hr",
    "li",
    "nav",
    "ol",
    "p",
    "pre",
    "section",
    "table",
    "tbody",
    "td",
    "tfoot",
    "th",
    "thead",
    "tr",
    "ul",
}

HIDDEN_TAGS = {"head", "script", "style", "title", "meta", "link"}
IMAGE_TYPES = {".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp"}
EBOOK_TYPES = {".epub", ".mobi", ".azw", ".azw3", ".mobl"}
SPREADSHEET_TYPES = {".xlsx", ".xlsm", ".xltx", ".xltm", ".xls"}
SUPPORTED_TYPES = EBOOK_TYPES | SPREADSHEET_TYPES
MAX_SHEET_ROWS = 1000
MAX_SHEET_COLS = 60
HTML_CHUNK_SIZE = 260_000
CACHE_VERSION = 2
CACHE_ROOT = os.path.join(
    os.environ.get("LOCALAPPDATA") or tempfile.gettempdir(),
    "EPUBReader",
    "mobi-cache",
)
MOBI_PREVIEW_RECORDS = 12
MOBI_PREVIEW_CHARS = 20000


def local_name(tag):
    return tag.rsplit("}", 1)[-1].lower()


def decode_bytes(data):
    for encoding in ("utf-8-sig", "utf-8", "utf-16", "gb18030", "latin-1"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def clean_text(value):
    return re.sub(r"\s+", " ", html.unescape(value or "")).strip()


def join_epub_path(base_dir, href):
    href = unquote((href or "").split("#", 1)[0])
    path = posixpath.normpath(posixpath.join(base_dir, href))
    return path.lstrip("/")


def path_key(path):
    return unquote((path or "").split("#", 1)[0]).lower()


def child_text(element, target_name):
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
    def __init__(
        self,
        file_path,
        archive,
        title,
        creator,
        chapters,
        temp_dir=None,
        source_format="EPUB",
        html_chunks=None,
    ):
        self.file_path = file_path
        self.archive = archive
        self.title = title
        self.creator = creator
        self.chapters = chapters
        self.temp_dir = temp_dir
        self.source_format = source_format
        self.html_chunks = html_chunks or {}

    @classmethod
    def open(cls, file_path, display_path=None, temp_dir=None, source_format="EPUB"):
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

            chapters = []
            for item_id in spine_ids:
                item = manifest.get(item_id)
                if not item:
                    continue
                if item.media_type not in {"application/xhtml+xml", "text/html", "application/xml"}:
                    continue

                full_path = join_epub_path(opf_dir, item.href)
                label = toc_labels.get(path_key(full_path)) or f"第 {len(chapters) + 1} 章"
                chapters.append(Chapter(label=label, path=full_path))

            if not chapters:
                raise ValueError("没有找到可阅读的章节。")

            if not title:
                title = os.path.splitext(os.path.basename(file_path))[0]

            chapters, html_chunks = cls._split_large_html_chapters(archive, chapters)
            return cls(display_path or file_path, archive, title, creator, chapters, temp_dir, source_format, html_chunks)
        except Exception:
            archive.close()
            if temp_dir:
                shutil.rmtree(temp_dir, ignore_errors=True)
            raise

    @staticmethod
    def _split_large_html_chapters(archive, chapters):
        expanded = []
        html_chunks = {}

        for chapter_index, chapter in enumerate(chapters, start=1):
            try:
                raw_bytes = archive.read(chapter.path)
            except KeyError:
                expanded.append(chapter)
                continue

            if len(raw_bytes) <= HTML_CHUNK_SIZE:
                expanded.append(chapter)
                continue

            raw_html = decode_bytes(raw_bytes)
            body = HtmlBook._extract_body(raw_html)
            chunks = HtmlBook._split_html(body)
            base_dir = posixpath.dirname(chapter.path)

            for chunk_index, chunk in enumerate(chunks, start=1):
                label = HtmlBook._extract_heading(chunk) or (
                    chapter.label if chunk_index == 1 else f"{chapter.label} - {chunk_index}"
                )
                chunk_path = posixpath.join(base_dir, f".reader_chunk_{chapter_index:04}_{chunk_index:04}.html")
                html_chunks[chunk_path] = f"<!doctype html><html><body>{chunk}</body></html>"
                expanded.append(Chapter(label=label, path=chunk_path))

        return expanded, html_chunks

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

    def read_text_file(self, internal_path):
        if internal_path in self.html_chunks:
            return self.html_chunks[internal_path]
        return decode_bytes(self.archive.read(internal_path))

    def read_binary_file(self, internal_path):
        return self.archive.read(internal_path)

    def close(self):
        self.archive.close()
        if self.temp_dir:
            shutil.rmtree(self.temp_dir, ignore_errors=True)
            self.temp_dir = None


class HtmlBook:
    def __init__(self, file_path, html_path, title, creator="", temp_dir=None, source_format="HTML", chapters=None):
        self.file_path = file_path
        self.html_path = html_path
        self.root_dir = os.path.dirname(html_path)
        self.title = title
        self.creator = creator
        self.temp_dir = temp_dir
        self.source_format = source_format
        self.chapters = chapters or [Chapter(label=title, path=html_path)]

    @classmethod
    def open(cls, file_path, html_path, temp_dir=None, source_format="HTML"):
        with open(html_path, "rb") as handle:
            raw_html = decode_bytes(handle.read())
        title = cls._extract_title(raw_html) or os.path.splitext(os.path.basename(file_path))[0]
        chapters = cls._build_chapters(html_path, raw_html, title)
        return cls(file_path, html_path, title, temp_dir=temp_dir, source_format=source_format, chapters=chapters)

    @staticmethod
    def _extract_title(raw_html):
        match = re.search(r"<title[^>]*>(.*?)</title>", raw_html, flags=re.IGNORECASE | re.DOTALL)
        if match:
            return clean_text(match.group(1))
        match = re.search(r"<h1[^>]*>(.*?)</h1>", raw_html, flags=re.IGNORECASE | re.DOTALL)
        if match:
            return clean_text(re.sub(r"<[^>]+>", " ", match.group(1)))
        return ""

    @classmethod
    def _build_chapters(cls, html_path, raw_html, title):
        if len(raw_html) <= HTML_CHUNK_SIZE:
            return [Chapter(label=title, path=html_path)]

        html_dir = os.path.dirname(html_path)
        body = cls._extract_body(raw_html)
        chunks = cls._split_html(body)
        chapters = []

        for index, chunk in enumerate(chunks, start=1):
            chunk_title = cls._extract_heading(chunk) or f"{title} - {index}"
            chunk_path = os.path.join(html_dir, f".reader_chunk_{index:04}.html")
            with open(chunk_path, "w", encoding="utf-8") as handle:
                handle.write(f"<!doctype html><html><body>{chunk}</body></html>")
            chapters.append(Chapter(label=chunk_title, path=chunk_path))

        return chapters or [Chapter(label=title, path=html_path)]

    @staticmethod
    def _extract_body(raw_html):
        match = re.search(r"<body[^>]*>(.*)</body>", raw_html, flags=re.IGNORECASE | re.DOTALL)
        return match.group(1) if match else raw_html

    @classmethod
    def _split_html(cls, body):
        pieces = cls._split_by_headings(body)
        if len(pieces) <= 1:
            pieces = cls._split_by_size(body)

        chunks = []
        current = []
        current_size = 0
        for piece in pieces:
            if len(piece) > HTML_CHUNK_SIZE:
                for small_piece in cls._split_by_size(piece):
                    chunks.append(small_piece)
                current = []
                current_size = 0
                continue
            if current and current_size + len(piece) > HTML_CHUNK_SIZE:
                chunks.append("".join(current))
                current = []
                current_size = 0
            current.append(piece)
            current_size += len(piece)

        if current:
            chunks.append("".join(current))
        return chunks

    @staticmethod
    def _split_by_headings(body):
        matches = list(re.finditer(r"<h[1-3]\b[^>]*>", body, flags=re.IGNORECASE))
        if len(matches) < 2:
            return [body]

        pieces = []
        if matches[0].start() > 0:
            pieces.append(body[: matches[0].start()])
        for index, match in enumerate(matches):
            end = matches[index + 1].start() if index + 1 < len(matches) else len(body)
            pieces.append(body[match.start() : end])
        return pieces

    @staticmethod
    def _split_by_size(text):
        tokens = re.split(r"(</p>|</div>|</section>|<br\s*/?>)\s*", text, flags=re.IGNORECASE)
        blocks = []
        for index in range(0, len(tokens), 2):
            block = tokens[index]
            delimiter = tokens[index + 1] if index + 1 < len(tokens) else ""
            combined = f"{block}{delimiter}"
            if combined.strip():
                blocks.append(combined)

        chunks = []
        current = []
        current_size = 0

        for block in blocks:
            if not block:
                continue
            if len(block) > HTML_CHUNK_SIZE:
                if current:
                    chunks.append("".join(current))
                    current = []
                    current_size = 0
                for start in range(0, len(block), HTML_CHUNK_SIZE):
                    chunks.append(block[start : start + HTML_CHUNK_SIZE])
                continue
            if current and current_size + len(block) > HTML_CHUNK_SIZE:
                chunks.append("".join(current))
                current = []
                current_size = 0
            current.append(block)
            current_size += len(block)

        if current:
            chunks.append("".join(current))
        return chunks or [text]

    @staticmethod
    def _extract_heading(raw_html):
        match = re.search(r"<h[1-3][^>]*>(.*?)</h[1-3]>", raw_html, flags=re.IGNORECASE | re.DOTALL)
        if not match:
            return ""
        return clean_text(re.sub(r"<[^>]+>", " ", match.group(1)))

    def read_text_file(self, internal_path):
        with open(internal_path, "rb") as handle:
            return decode_bytes(handle.read())

    def read_binary_file(self, internal_path):
        path = internal_path
        if not os.path.isabs(path):
            path = os.path.join(self.root_dir, path)
        with open(os.path.normpath(path), "rb") as handle:
            return handle.read()

    def close(self):
        if self.temp_dir:
            shutil.rmtree(self.temp_dir, ignore_errors=True)
            self.temp_dir = None


class SpreadsheetBook:
    def __init__(self, file_path, title, sheets, workbook=None, source_format="Excel"):
        self.file_path = file_path
        self.title = title
        self.creator = ""
        self.sheets = sheets
        self.workbook = workbook
        self.source_format = source_format
        self.chapters = [Chapter(label=sheet["name"], path=str(index)) for index, sheet in enumerate(sheets)]

    @classmethod
    def open(cls, file_path):
        ext = os.path.splitext(file_path)[1].lower()
        title = os.path.basename(file_path)
        if ext == ".xls":
            workbook = xlrd.open_workbook(file_path, on_demand=True)
            sheets = cls._read_xls_sheets(workbook)
        else:
            workbook = openpyxl.load_workbook(file_path, read_only=True, data_only=True)
            sheets = cls._read_xlsx_sheets(workbook)
        return cls(file_path, title, sheets, workbook=workbook)

    @staticmethod
    def _read_xlsx_sheets(workbook):
        sheets = []
        for sheet in workbook.worksheets:
            rows = []
            max_row = min(sheet.max_row or 0, MAX_SHEET_ROWS)
            max_col = min(sheet.max_column or 0, MAX_SHEET_COLS)
            for row in sheet.iter_rows(max_row=max_row, max_col=max_col, values_only=True):
                rows.append([format_cell_value(value) for value in row])
            sheets.append(
                {
                    "name": sheet.title,
                    "rows": rows,
                    "truncated": (sheet.max_row or 0) > MAX_SHEET_ROWS or (sheet.max_column or 0) > MAX_SHEET_COLS,
                }
            )
        return sheets

    @staticmethod
    def _read_xls_sheets(workbook):
        sheets = []
        for sheet in workbook.sheets():
            rows = []
            row_count = min(sheet.nrows, MAX_SHEET_ROWS)
            col_count = min(sheet.ncols, MAX_SHEET_COLS)
            for row_index in range(row_count):
                rows.append([format_cell_value(sheet.cell_value(row_index, col_index)) for col_index in range(col_count)])
            sheets.append(
                {
                    "name": sheet.name,
                    "rows": rows,
                    "truncated": sheet.nrows > MAX_SHEET_ROWS or sheet.ncols > MAX_SHEET_COLS,
                }
            )
        return sheets

    def read_text_file(self, internal_path):
        sheet = self.sheets[int(internal_path)]
        lines = [f"<h1>{html.escape(sheet['name'])}</h1>"]
        if sheet["truncated"]:
            lines.append(f"<p>只显示前 {MAX_SHEET_ROWS} 行、{MAX_SHEET_COLS} 列。</p>")

        for row in sheet["rows"]:
            if not any(cell for cell in row):
                continue
            line = " | ".join(cell if cell else "" for cell in row).rstrip()
            lines.append(f"<p>{html.escape(line)}</p>")

        if len(lines) == 1:
            lines.append("<p>这个工作表没有可显示的内容。</p>")

        return "\n".join(lines)

    def read_binary_file(self, internal_path):
        raise FileNotFoundError(internal_path)

    def close(self):
        if hasattr(self.workbook, "close"):
            self.workbook.close()
        elif hasattr(self.workbook, "release_resources"):
            self.workbook.release_resources()


def format_cell_value(value):
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def file_signature(file_path):
    stat = os.stat(file_path)
    return {
        "path": os.path.abspath(file_path),
        "size": stat.st_size,
        "mtime_ns": stat.st_mtime_ns,
        "version": CACHE_VERSION,
    }


def cache_key_for(file_path):
    signature = file_signature(file_path)
    raw = json.dumps(signature, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def cache_paths_for(file_path):
    cache_dir = os.path.join(CACHE_ROOT, cache_key_for(file_path))
    return cache_dir, os.path.join(cache_dir, "metadata.json")


def open_extracted_mobi_book(file_path, extracted_path, temp_dir=None):
    ext = os.path.splitext(extracted_path)[1].lower()
    source_format = os.path.splitext(file_path)[1].lstrip(".").upper()

    if ext == ".epub":
        return EpubBook.open(extracted_path, display_path=file_path, temp_dir=temp_dir, source_format=source_format)
    if ext in {".html", ".htm"}:
        return HtmlBook.open(file_path, extracted_path, temp_dir=temp_dir, source_format=source_format)
    raise ValueError(f"{source_format} 已解包为 {ext or '未知'} 文件，当前阅读器暂不支持这个结果。")


def open_cached_mobi_book(file_path):
    cache_dir, metadata_path = cache_paths_for(file_path)
    if not os.path.isfile(metadata_path):
        return None

    try:
        with open(metadata_path, "r", encoding="utf-8") as handle:
            metadata = json.load(handle)
        if metadata.get("source") != file_signature(file_path):
            return None

        extracted_path = os.path.join(cache_dir, metadata["extracted_rel"])
        if not os.path.isfile(extracted_path):
            return None

        return open_extracted_mobi_book(file_path, extracted_path, temp_dir=None)
    except Exception:
        shutil.rmtree(cache_dir, ignore_errors=True)
        return None


def save_mobi_cache(file_path, temp_dir, extracted_path):
    os.makedirs(CACHE_ROOT, exist_ok=True)
    cache_dir, metadata_path = cache_paths_for(file_path)
    staging_dir = f"{cache_dir}.tmp-{os.getpid()}-{int(time.time() * 1000)}"

    shutil.rmtree(staging_dir, ignore_errors=True)
    shutil.copytree(temp_dir, staging_dir)

    extracted_rel = os.path.relpath(extracted_path, temp_dir)
    metadata = {
        "source": file_signature(file_path),
        "extracted_rel": extracted_rel,
        "created_at": time.time(),
    }
    with open(os.path.join(staging_dir, "metadata.json"), "w", encoding="utf-8") as handle:
        json.dump(metadata, handle, ensure_ascii=False, indent=2)

    shutil.rmtree(cache_dir, ignore_errors=True)
    os.rename(staging_dir, cache_dir)
    return os.path.join(cache_dir, extracted_rel)


def open_mobi_like_book(file_path):
    cached_book = open_cached_mobi_book(file_path)
    if cached_book:
        return cached_book

    temp_dir, extracted_path = mobi.extract(file_path)

    try:
        try:
            cached_path = save_mobi_cache(file_path, temp_dir, extracted_path)
            book = open_extracted_mobi_book(file_path, cached_path, temp_dir=None)
            shutil.rmtree(temp_dir, ignore_errors=True)
            return book
        except Exception:
            return open_extracted_mobi_book(file_path, extracted_path, temp_dir=temp_dir)
    except Exception:
        shutil.rmtree(temp_dir, ignore_errors=True)
        raise


def open_supported_book(file_path):
    ext = os.path.splitext(file_path)[1].lower()
    if ext == ".epub":
        return EpubBook.open(file_path)
    if ext in {".mobi", ".azw", ".azw3", ".mobl"}:
        return open_mobi_like_book(file_path)
    if ext in SPREADSHEET_TYPES:
        return SpreadsheetBook.open(file_path)
    raise ValueError("请选择 EPUB、MOBI、AZW3 或 Excel 文件。")


def is_mobi_like_file(file_path):
    return os.path.splitext(file_path)[1].lower() in {".mobi", ".azw", ".azw3", ".mobl"}


def has_valid_mobi_cache(file_path):
    cache_dir, metadata_path = cache_paths_for(file_path)
    if not os.path.isfile(metadata_path):
        return False
    try:
        with open(metadata_path, "r", encoding="utf-8") as handle:
            metadata = json.load(handle)
        extracted_path = os.path.join(cache_dir, metadata.get("extracted_rel", ""))
        return metadata.get("source") == file_signature(file_path) and os.path.isfile(extracted_path)
    except Exception:
        return False


def find_best_mobi_header(sectionizer):
    headers = [MobiHeader(sectionizer, 0)]
    first = headers[0]
    if first.isK8():
        return first

    for index in range(len(sectionizer.sectionoffsets) - 1):
        before, after = sectionizer.sectionoffsets[index : index + 2]
        if (after - before) == 8 and sectionizer.loadSection(index) == b"BOUNDARY":
            try:
                headers.append(MobiHeader(sectionizer, index + 1))
            except Exception:
                pass
            break

    return next((header for header in headers if header.isK8()), first)


def trim_mobi_trailing_data(header, data):
    def trailing_size(value):
        num = 0
        for byte in value[-4:]:
            if byte & 0x80:
                num = 0
            num = (num << 7) | (byte & 0x7F)
        return num

    multibyte = 0
    trailers = 0
    if header.sect.ident == b"BOOKMOBI":
        mobi_length = struct.unpack_from(b">L", header.header, 0x14)[0]
        mobi_version = struct.unpack_from(b">L", header.header, 0x68)[0]
        if mobi_length >= 0xE4 and mobi_version >= 5:
            flags = struct.unpack_from(b">H", header.header, 0xF2)[0]
            multibyte = flags & 1
            while flags > 1:
                if flags & 2:
                    trailers += 1
                flags >>= 1

    for _ in range(trailers):
        size = trailing_size(data)
        if size <= 0 or size > len(data):
            break
        data = data[:-size]

    if multibyte and data:
        size = (data[-1] & 3) + 1
        if size <= len(data):
            data = data[:-size]

    return data


def html_to_preview_text(raw_html):
    text = re.sub(r"(?is)<(script|style|head)[^>]*>.*?</\1>", " ", raw_html)
    text = re.sub(r"(?i)<br\s*/?>", "\n", text)
    text = re.sub(r"(?i)</(p|div|section|h[1-6]|li|tr)>", "\n", text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    lines = [re.sub(r"\s+", " ", line).strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


def extract_mobi_quick_preview(file_path, max_records=MOBI_PREVIEW_RECORDS, max_chars=MOBI_PREVIEW_CHARS):
    sectionizer = Sectionizer(file_path)
    if sectionizer.ident not in {b"BOOKMOBI", b"TEXtREAd"}:
        return None

    header = find_best_mobi_header(sectionizer)
    if header.isEncrypted():
        return None

    chunks = []
    for index in range(1, min(header.records, max_records) + 1):
        raw = trim_mobi_trailing_data(header, sectionizer.loadSection(header.start + index))
        chunks.append(header.unpack(raw))
        if sum(len(chunk) for chunk in chunks) >= max_chars * 4:
            break

    if not chunks:
        return None

    raw_html = b"".join(chunks).decode(header.codec, errors="replace")
    preview = html_to_preview_text(raw_html)
    if len(preview) > max_chars:
        preview = preview[:max_chars].rsplit("\n", 1)[0]
    preview = preview.strip()
    if len(preview) < 80:
        return None
    return header.title or os.path.basename(file_path), preview


class ChapterParser(HTMLParser):
    def __init__(self, base_dir):
        super().__init__(convert_charrefs=True)
        self.base_dir = base_dir
        self.hidden_depth = 0
        self.current_heading = None
        self.segments = []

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


class EpubReaderApp(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title("EPUB Reader")
        self.geometry("1120x740")
        self.minsize(820, 520)

        self.book = None
        self.chapter_index = 0
        self.font_size = 14
        self.theme = tk.StringVar(value="light")
        self.image_refs = []
        self.loading = False
        self.open_request_id = 0
        self.is_closing = False
        self.open_results = queue.Queue()
        self.open_started_at = 0

        self._build_ui()
        self._configure_tags()
        self._bind_events()
        self.after(100, self._poll_open_results)

    def _build_ui(self):
        self.configure(bg="#f7f6f2")

        toolbar = ttk.Frame(self, padding=(10, 8))
        toolbar.pack(side=tk.TOP, fill=tk.X)

        self.open_button = ttk.Button(toolbar, text="打开文件", command=self.open_dialog)
        self.open_button.pack(side=tk.LEFT)

        self.prev_button = ttk.Button(toolbar, text="上一章", command=self.prev_chapter, state=tk.DISABLED)
        self.prev_button.pack(side=tk.LEFT, padx=(8, 0))

        self.next_button = ttk.Button(toolbar, text="下一章", command=self.next_chapter, state=tk.DISABLED)
        self.next_button.pack(side=tk.LEFT, padx=(6, 0))

        ttk.Separator(toolbar, orient=tk.VERTICAL).pack(side=tk.LEFT, fill=tk.Y, padx=12)

        ttk.Button(toolbar, text="A-", width=4, command=self.decrease_font).pack(side=tk.LEFT)
        ttk.Button(toolbar, text="A+", width=4, command=self.increase_font).pack(side=tk.LEFT, padx=(6, 0))

        ttk.Label(toolbar, text="主题").pack(side=tk.LEFT, padx=(12, 4))
        self.theme_box = ttk.Combobox(
            toolbar,
            width=7,
            state="readonly",
            textvariable=self.theme,
            values=("light", "sepia", "dark"),
        )
        self.theme_box.pack(side=tk.LEFT)

        self.progress_label = ttk.Label(toolbar, text="0 / 0")
        self.progress_label.pack(side=tk.RIGHT)

        pane = ttk.PanedWindow(self, orient=tk.HORIZONTAL)
        pane.pack(side=tk.TOP, fill=tk.BOTH, expand=True)

        sidebar = ttk.Frame(pane, width=270)
        pane.add(sidebar, weight=0)

        title_frame = ttk.Frame(sidebar, padding=(10, 10, 10, 6))
        title_frame.pack(side=tk.TOP, fill=tk.X)
        self.title_label = ttk.Label(title_frame, text="未打开文件", font=("Microsoft YaHei UI", 12, "bold"), wraplength=240)
        self.title_label.pack(anchor=tk.W)
        self.meta_label = ttk.Label(title_frame, text="", foreground="#69736d", wraplength=240)
        self.meta_label.pack(anchor=tk.W, pady=(4, 0))

        self.chapter_list = tk.Listbox(
            sidebar,
            activestyle="dotbox",
            borderwidth=0,
            highlightthickness=0,
            exportselection=False,
            font=("Microsoft YaHei UI", 10),
        )
        self.chapter_list.pack(side=tk.LEFT, fill=tk.BOTH, expand=True, padx=(8, 0), pady=(0, 8))
        list_scroll = ttk.Scrollbar(sidebar, orient=tk.VERTICAL, command=self.chapter_list.yview)
        list_scroll.pack(side=tk.RIGHT, fill=tk.Y, pady=(0, 8))
        self.chapter_list.configure(yscrollcommand=list_scroll.set)

        reader_frame = ttk.Frame(pane)
        pane.add(reader_frame, weight=1)

        self.text = tk.Text(
            reader_frame,
            wrap=tk.WORD,
            undo=False,
            padx=42,
            pady=32,
            borderwidth=0,
            highlightthickness=0,
            font=("Microsoft YaHei UI", self.font_size),
        )
        self.text.pack(side=tk.LEFT, fill=tk.BOTH, expand=True)
        text_scroll = ttk.Scrollbar(reader_frame, orient=tk.VERTICAL, command=self.text.yview)
        text_scroll.pack(side=tk.RIGHT, fill=tk.Y)
        self.text.configure(yscrollcommand=text_scroll.set)

        self.status = ttk.Label(self, text="准备就绪", anchor=tk.W, padding=(10, 5))
        self.status.pack(side=tk.BOTTOM, fill=tk.X)

    def _configure_tags(self):
        self.text.tag_configure("h1", font=("Microsoft YaHei UI", self.font_size + 8, "bold"), spacing1=12, spacing3=10)
        self.text.tag_configure("h2", font=("Microsoft YaHei UI", self.font_size + 5, "bold"), spacing1=10, spacing3=8)
        self.text.tag_configure("h3", font=("Microsoft YaHei UI", self.font_size + 3, "bold"), spacing1=8, spacing3=6)
        self.text.tag_configure("body", spacing1=2, spacing3=4)
        self.text.tag_configure("image_error", foreground="#9b3828")

    def _bind_events(self):
        self.chapter_list.bind("<<ListboxSelect>>", self.on_chapter_selected)
        self.theme_box.bind("<<ComboboxSelected>>", lambda _event: self.apply_theme())
        self.bind("<Left>", lambda _event: self.prev_chapter())
        self.bind("<Right>", lambda _event: self.next_chapter())
        self.bind("<Control-o>", lambda _event: self.open_dialog())
        self.protocol("WM_DELETE_WINDOW", self.on_close)

    def open_dialog(self):
        file_path = filedialog.askopenfilename(
            title="打开文件",
            filetypes=(
                ("支持的文件", "*.epub *.mobi *.azw *.azw3 *.mobl *.xlsx *.xlsm *.xltx *.xltm *.xls"),
                ("电子书", "*.epub *.mobi *.azw *.azw3 *.mobl"),
                ("Excel 文件", "*.xlsx *.xlsm *.xltx *.xltm *.xls"),
                ("所有文件", "*.*"),
            ),
        )
        if file_path:
            self.open_file(file_path)

    def open_file(self, file_path):
        if os.path.splitext(file_path)[1].lower() not in SUPPORTED_TYPES:
            messagebox.showerror("无法打开", "请选择 EPUB、MOBI、AZW3 或 Excel 文件。")
            return
        if self.loading:
            return

        self.open_request_id += 1
        request_id = self.open_request_id
        self._begin_open(file_path)

        def worker():
            book = None
            error = None
            if is_mobi_like_file(file_path) and not has_valid_mobi_cache(file_path):
                try:
                    preview = extract_mobi_quick_preview(file_path)
                    if preview:
                        title, text = preview
                        self.open_results.put(("preview", request_id, title, text))
                except Exception:
                    pass

            try:
                book = open_supported_book(file_path)
            except Exception as exc:
                error = exc

            self.open_results.put(("result", request_id, file_path, book, error))

        threading.Thread(target=worker, daemon=True).start()

    def open_epub(self, file_path):
        self.open_file(file_path)

    def _poll_open_results(self):
        while True:
            try:
                item = self.open_results.get_nowait()
            except queue.Empty:
                break
            if item[0] == "preview":
                _kind, request_id, title, text = item
                self._show_quick_preview(request_id, title, text)
            elif item[0] == "result":
                _kind, request_id, file_path, book, error = item
                self._finish_open(request_id, file_path, book, error)

        if not self.is_closing:
            self.after(100, self._poll_open_results)

    def _tick_open_elapsed(self):
        if not self.loading:
            return
        elapsed = int(time.monotonic() - self.open_started_at)
        self.progress_label.configure(text=f"解包中 {elapsed}s")
        self.status.configure(text=f"正在处理大文件，首次打开会建立缓存，已用 {elapsed} 秒")
        self.after(1000, self._tick_open_elapsed)

    def _show_quick_preview(self, request_id, title, text):
        if self.is_closing or request_id != self.open_request_id or not self.loading:
            return

        self.title_label.configure(text=f"{title}（快速预览）")
        self.meta_label.configure(text="正在继续完整解包；预览内容会在正式解析完成后自动替换。")
        self.chapter_list.delete(0, tk.END)
        self.chapter_list.insert(tk.END, "快速预览")
        self.text.configure(state=tk.NORMAL)
        self.text.delete("1.0", tk.END)
        self.text.insert(tk.END, text)
        self.text.mark_set(tk.INSERT, "1.0")
        self.text.see("1.0")
        self.text.configure(state=tk.DISABLED)
        self.status.configure(text="已显示快速预览，正在继续完整解包和建立缓存...")

    def _begin_open(self, file_path):
        self.loading = True
        self.open_started_at = time.monotonic()
        self.open_button.configure(state=tk.DISABLED)
        self.prev_button.configure(state=tk.DISABLED)
        self.next_button.configure(state=tk.DISABLED)
        self.progress_label.configure(text="正在打开")
        self.status.configure(text=f"正在打开：{file_path}")
        self.title_label.configure(text="正在打开文件...")
        self.meta_label.configure(text="MOBI/AZW3 首次解包较慢，完成后会缓存，下次打开会更快。")
        self.chapter_list.delete(0, tk.END)
        self.text.configure(state=tk.NORMAL)
        self.text.delete("1.0", tk.END)
        self.text.insert(tk.END, "正在打开文件，请稍等...\n\n大 MOBI/AZW3 文件首次需要先解包，完成后会写入本地缓存，下次打开会更快。")
        self.text.configure(state=tk.DISABLED)
        self.update_idletasks()
        self.after(1000, self._tick_open_elapsed)

    def _finish_open(self, request_id, file_path, book, error):
        if self.is_closing:
            if book:
                book.close()
            return

        if request_id != self.open_request_id:
            if book:
                book.close()
            return

        self.loading = False
        self.open_button.configure(state=tk.NORMAL)

        if error:
            messagebox.showerror("无法打开文件", str(error))
            self.status.configure(text="打开失败")
            self.title_label.configure(text="未打开文件")
            self.meta_label.configure(text="")
            self.progress_label.configure(text="0 / 0")
            return

        try:
            if self.book:
                self.book.close()
            self.book = book
            self.chapter_index = 0
            self._refresh_book_info()
            self._load_chapter(0)
            elapsed = time.monotonic() - self.open_started_at
            self.status.configure(text=f"已打开：{file_path}（用时 {elapsed:.1f}s）")
        except Exception as exc:
            if book:
                book.close()
            self.book = None
            messagebox.showerror("无法打开文件", str(exc))
            self.status.configure(text="打开失败")

    def _refresh_book_info(self):
        self.title(self.book.title)
        self.title_label.configure(text=self.book.title)
        meta_parts = [part for part in (self.book.creator, os.path.basename(self.book.file_path)) if part]
        self.meta_label.configure(text=" · ".join(meta_parts))

        self.chapter_list.delete(0, tk.END)
        for chapter in self.book.chapters:
            self.chapter_list.insert(tk.END, chapter.label)

        self._update_buttons()

    def _load_chapter(self, index):
        if not self.book or index < 0 or index >= len(self.book.chapters):
            return

        self.chapter_index = index
        chapter = self.book.chapters[index]
        base_dir = posixpath.dirname(chapter.path)

        try:
            raw_html = self.book.read_text_file(chapter.path)
            parser = ChapterParser(base_dir)
            parser.feed(raw_html)
            self._render_segments(parser.segments)
            self._select_current_chapter()
            self._update_buttons()
            self.status.configure(text=chapter.label)
        except Exception as exc:
            messagebox.showerror("章节读取失败", str(exc))

    def _render_segments(self, segments):
        self.text.configure(state=tk.NORMAL)
        self.text.delete("1.0", tk.END)
        self.image_refs.clear()

        for kind, value, tag in segments:
            if kind == "newline":
                self.text.insert(tk.END, "\n")
            elif kind == "text":
                self.text.insert(tk.END, value, tag or "body")
            elif kind == "image":
                self._insert_image(value)

        self.text.mark_set(tk.INSERT, "1.0")
        self.text.see("1.0")
        self.text.configure(state=tk.DISABLED)

    def _insert_image(self, internal_path):
        ext = posixpath.splitext(internal_path)[1].lower()
        if ext not in IMAGE_TYPES:
            return

        try:
            data = self.book.read_binary_file(internal_path)
            image = Image.open(BytesIO(data))
            max_width = max(320, self.text.winfo_width() - 110)
            image.thumbnail((max_width, 640))
            photo = ImageTk.PhotoImage(image)
            self.image_refs.append(photo)
            self.text.image_create(tk.END, image=photo)
            self.text.insert(tk.END, "\n")
        except Exception:
            self.text.insert(tk.END, f"\n[图片无法显示：{internal_path}]\n", "image_error")

    def _select_current_chapter(self):
        self.chapter_list.selection_clear(0, tk.END)
        self.chapter_list.selection_set(self.chapter_index)
        self.chapter_list.activate(self.chapter_index)
        self.chapter_list.see(self.chapter_index)

    def _update_buttons(self):
        has_book = bool(self.book)
        total = len(self.book.chapters) if self.book else 0
        self.prev_button.configure(state=tk.NORMAL if has_book and self.chapter_index > 0 else tk.DISABLED)
        self.next_button.configure(state=tk.NORMAL if has_book and self.chapter_index < total - 1 else tk.DISABLED)
        self.progress_label.configure(text=f"{self.chapter_index + 1 if has_book else 0} / {total}")

    def on_chapter_selected(self, _event):
        selection = self.chapter_list.curselection()
        if selection and selection[0] != self.chapter_index:
            self._load_chapter(selection[0])

    def prev_chapter(self):
        if self.book and self.chapter_index > 0:
            self._load_chapter(self.chapter_index - 1)

    def next_chapter(self):
        if self.book and self.chapter_index < len(self.book.chapters) - 1:
            self._load_chapter(self.chapter_index + 1)

    def increase_font(self):
        self.font_size = min(24, self.font_size + 1)
        self._apply_font_size()

    def decrease_font(self):
        self.font_size = max(10, self.font_size - 1)
        self._apply_font_size()

    def _apply_font_size(self):
        self.text.configure(font=("Microsoft YaHei UI", self.font_size))
        self._configure_tags()
        if self.book:
            self._load_chapter(self.chapter_index)

    def apply_theme(self):
        theme = self.theme.get()
        if theme == "dark":
            colors = {
                "bg": "#191c19",
                "fg": "#f1f3ed",
                "insert": "#f1f3ed",
                "select": "#244b42",
            }
        elif theme == "sepia":
            colors = {
                "bg": "#fff8ea",
                "fg": "#2d261b",
                "insert": "#2d261b",
                "select": "#ead7b8",
            }
        else:
            colors = {
                "bg": "#fffdf7",
                "fg": "#202522",
                "insert": "#202522",
                "select": "#dcece6",
            }

        self.text.configure(
            background=colors["bg"],
            foreground=colors["fg"],
            insertbackground=colors["insert"],
            selectbackground=colors["select"],
        )

    def on_close(self):
        self.is_closing = True
        if self.book:
            self.book.close()
        self.destroy()


def main():
    app = EpubReaderApp()
    app.apply_theme()

    if len(sys.argv) > 1 and os.path.splitext(sys.argv[1])[1].lower() in SUPPORTED_TYPES:
        file_path = sys.argv[1]
        app.after(100, lambda: app.open_file(file_path))

    app.mainloop()


if __name__ == "__main__":
    main()
