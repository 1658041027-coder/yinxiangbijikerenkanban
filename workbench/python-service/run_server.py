"""PyInstaller 入口：启动 EPUB FastAPI 服务。"""
import os
import sys

if getattr(sys, 'frozen', False):
    base = getattr(sys, '_MEIPASS', os.path.dirname(sys.executable))
    os.chdir(base)
    if base not in sys.path:
        sys.path.insert(0, base)

import uvicorn

import main  # noqa: F401 — 确保打包时收集 main / epub_core

if __name__ == '__main__':
    uvicorn.run(
        main.app,
        host='127.0.0.1',
        port=8765,
        log_level='info',
        access_log=False,
    )
