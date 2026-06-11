# EPUB Python 服务

与 `epub-reader-python` 同源解析逻辑，供知识库 EPUB 预览使用。

## 开发

```powershell
pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8765
```

或在 workbench 根目录：

```powershell
npm run dev:epub-py
npm run dev:all
```

## 打包进便携版 exe

```powershell
pip install pyinstaller
cd ..
npm run build:epub-py
```

生成 `python-service/dist/EPUBService.exe`，再由 `npm run pack:exe` 打入 `resources/EPUBService/`。
