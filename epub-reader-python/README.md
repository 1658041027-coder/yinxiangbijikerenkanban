# EPUB Reader Fast

一个 Windows 阅读器源码版，使用 Python/Tkinter 编写，支持：

- 打开 `.epub` 文件
- 打开 `.mobi`、`.azw`、`.azw3` Kindle 电子书
- 打开 Excel 工作簿：`.xlsx`、`.xlsm`、`.xltx`、`.xltm`、`.xls`
- 读取书名、作者、章节目录
- 上一章/下一章导航
- 显示正文和常见图片格式
- 字号调整与浅色/柔和/深色主题

Excel 文件会按工作表显示，每个工作表最多显示前 1000 行、60 列，避免超大表格让界面卡死。

MOBI/AZW3 大文件首次打开会先尝试显示快速预览文字，同时后台继续完整解包。程序会把解包结果缓存到用户本地目录；同一个文件未修改时，再次打开会直接读取缓存。

缓存位置：`%LOCALAPPDATA%\EPUBReader\mobi-cache`

## 依赖

```powershell
python -m pip install -r requirements.txt
```

## 运行

```powershell
python epub_reader.py
```

## 打包

```powershell
python -m PyInstaller --noconfirm --onefile --windowed --name EPUBReader_Fast epub_reader.py
```

打包完成后，exe 位于 `dist\EPUBReader_Fast.exe`。
