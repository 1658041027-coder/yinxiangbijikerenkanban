"""EPUB 预览 FastAPI 服务 — 与 epub-reader-python 相同解析逻辑。"""
from __future__ import annotations

import os
import tempfile
import time
import uuid

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from epub_core import EpubBook, render_chapter_html

app = FastAPI(title="EPUB Preview Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

SESSIONS: dict[str, dict] = {}
SESSION_TTL_SECONDS = 60 * 60


def _cleanup_session(session_id: str) -> None:
    session = SESSIONS.pop(session_id, None)
    if not session:
        return
    try:
        session["book"].close()
    except Exception:
        pass
    temp_path = session.get("temp_path")
    if temp_path and os.path.exists(temp_path):
        try:
            os.unlink(temp_path)
        except OSError:
            pass


def _purge_stale_sessions() -> None:
    now = time.time()
    stale = [sid for sid, s in SESSIONS.items() if now - s.get("created_at", now) > SESSION_TTL_SECONDS]
    for sid in stale:
        _cleanup_session(sid)


@app.get("/api/epub/health")
def health():
    return {"ok": True, "engine": "python", "sessions": len(SESSIONS)}


@app.post("/api/epub/open")
async def open_epub(file: UploadFile = File(...)):
    _purge_stale_sessions()

    filename = (file.filename or "").strip()
    if not filename.lower().endswith(".epub"):
        raise HTTPException(status_code=400, detail="请上传 .epub 文件")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="文件为空")

    fd, temp_path = tempfile.mkstemp(suffix=".epub")
    try:
        os.write(fd, data)
    finally:
        os.close(fd)

    try:
        book = EpubBook.open(temp_path)
    except Exception as exc:
        os.unlink(temp_path)
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    session_id = str(uuid.uuid4())
    SESSIONS[session_id] = {
        "book": book,
        "temp_path": temp_path,
        "created_at": time.time(),
        "filename": filename,
    }

    return {
        "sessionId": session_id,
        "title": book.title,
        "creator": book.creator,
        "chapters": [{"index": i, "label": ch.label} for i, ch in enumerate(book.chapters)],
    }


@app.get("/api/epub/{session_id}/chapters/{index}")
def get_chapter(session_id: str, index: int):
    session = SESSIONS.get(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="会话已过期，请重新打开 EPUB")

    book: EpubBook = session["book"]
    if index < 0 or index >= len(book.chapters):
        raise HTTPException(status_code=404, detail="章节不存在")

    try:
        html_content = render_chapter_html(book, index)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {
        "html": html_content,
        "label": book.chapters[index].label,
        "index": index,
    }


@app.delete("/api/epub/{session_id}")
def close_session(session_id: str):
    _cleanup_session(session_id)
    return {"ok": True}
