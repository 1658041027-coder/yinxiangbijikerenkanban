# EPUB Reader 实现分析

本文档说明本项目如何打开和解析 EPUB 文件，以及所使用的技术栈。

## 核心思路

EPUB 本质上是一个 **ZIP 压缩包**，里面装着 XML 元数据、HTML/XHTML 章节和图片等资源。本项目**没有使用专门的 EPUB 库**（如 `ebooklib`），而是用 Python 标准库自己实现了从解压到解析、再到渲染的完整流程。

---

## 用到的技术

| 层次 | 技术 | 作用 |
|------|------|------|
| 语言 | Python 3 | 整体实现 |
| 压缩包 | `zipfile`（标准库） | 把 `.epub` 当作 ZIP 打开，读取内部文件 |
| XML 解析 | `xml.etree.ElementTree`（标准库） | 解析 `container.xml`、`.opf`、目录（NCX/nav） |
| HTML 解析 | `html.parser.HTMLParser`（标准库） | 从章节 XHTML 中提取文本和图片 |
| GUI | `tkinter` / `ttk`（标准库） | 窗口、按钮、目录列表、正文显示 |
| 图片 | **Pillow** (`PIL` + `ImageTk`) | 解码 EPUB 内嵌图片并显示 |
| 打包 | PyInstaller（可选） | 打成 Windows 单文件 exe |

依赖很少：运行时主要多一个 **Pillow**，其余几乎都是标准库。

---

## 打开 EPUB 的完整流程

```mermaid
flowchart TD
    A[用户选择 .epub 文件] --> B[zipfile.ZipFile 打开压缩包]
    B --> C[读取 META-INF/container.xml]
    C --> D[找到 rootfile 指向的 .opf 文件]
    D --> E[解析 OPF：metadata / manifest / spine]
    E --> F[读取目录：EPUB3 nav 或 EPUB2 NCX]
    F --> G[按 spine 顺序构建章节列表]
    G --> H[从 ZIP 读取章节 XHTML]
    H --> I[ChapterParser 解析 HTML]
    I --> J[tk.Text 渲染文本 + PIL 显示图片]
```

### 1. 当作 ZIP 打开

入口在 `EpubBook.open()`：

```python
archive = zipfile.ZipFile(file_path)
```

`.epub` 改后缀就是 `.zip`，所以直接用 `zipfile` 读取内部任意文件。

### 2. 定位「书的内容清单」（OPF）

EPUB 规范要求压缩包里有 `META-INF/container.xml`，其中 `rootfile` 指向 `.opf` 文件：

```python
container = ET.fromstring(archive.read("META-INF/container.xml"))
# 找到 rootfile 的 full-path 属性
opf_root = ET.fromstring(archive.read(rootfile))
```

`.opf` 是整本书的「目录索引」，包含书名、作者、所有资源列表和阅读顺序。

### 3. 解析 OPF 三部分

- **metadata**：书名（`title`）、作者（`creator`）
- **manifest**：所有资源清单（每章 HTML、图片、CSS 等），每个资源有 `id`、`href`、`media-type`
- **spine**：实际阅读顺序，按 `itemref` 的 `idref` 排列章节

对应代码中的 `_read_metadata()`、`_read_manifest()`、`_read_spine()` 方法。

### 4. 读取章节目录（兼容 EPUB2 / EPUB3）

- **EPUB3**：从 manifest 里带 `nav` 属性的项，解析 HTML `<nav>` 里的链接
- **EPUB2**：从 `spine` 的 `toc` 或 `application/x-dtbncx+xml` 类型的 NCX 文件读取

对应 `_read_toc_labels()` 方法，内部调用 `_read_epub3_nav()` 或 `_read_epub2_ncx()`。

### 5. 构建章节列表

按 `spine` 顺序遍历，只保留 HTML/XHTML 类型资源，再匹配目录里的章节标题：

```python
for item_id in spine_ids:
    item = manifest.get(item_id)
    if item.media_type not in {"application/xhtml+xml", "text/html", "application/xml"}:
        continue
    full_path = join_epub_path(opf_dir, item.href)
    label = toc_labels.get(path_key(full_path)) or f"第 {len(chapters) + 1} 章"
    chapters.append(Chapter(label=label, path=full_path))
```

---

## 章节内容如何显示

### HTML → 纯文本 + 图片片段

`ChapterParser` 继承标准库的 `HTMLParser`，逐标签扫描：

- 跳过 `<head>`、`<style>`、`<script>` 等
- 块级标签（`<p>`、`<div>`、`<h1>` 等）插入换行
- `<h1>`~`<h3>` 加粗标题样式
- `<img src="...">` 记录为图片片段，路径相对章节文件解析

解析结果以 `segments` 列表存储，每项为 `(类型, 内容, 样式标签)` 三元组，类型包括 `text`、`image`、`newline`。

### 渲染到界面

- **文本**：写入 `tk.Text` 控件，用 tag 区分标题/正文样式
- **图片**：从 ZIP 读二进制 → `PIL.Image.open(BytesIO(data))` 缩放 → `ImageTk.PhotoImage` 嵌入 Text 控件

```python
data = self.book.read_binary_file(internal_path)
image = Image.open(BytesIO(data))
image.thumbnail((max_width, 640))
photo = ImageTk.PhotoImage(image)
self.text.image_create(tk.END, image=photo)
```

---

## 关键类说明

| 类名 | 职责 |
|------|------|
| `EpubBook` | 打开 EPUB、解析元数据/目录/章节列表，提供文件读取接口 |
| `ChapterParser` | 将章节 XHTML 解析为文本和图片片段 |
| `EpubReaderApp` | Tkinter 主窗口，负责 UI 交互与章节渲染 |

---

## 设计特点与局限

### 优点

- 零 EPUB 专用依赖，逻辑清晰、代码集中在一个文件
- 同时支持 EPUB2（NCX）和 EPUB3（nav）
- 多编码兜底（utf-8、gb18030 等），对中文书较友好

### 局限

- 不渲染 CSS 样式，排版较朴素
- 不支持 EPUB 内嵌字体、复杂布局、MathML 等
- HTML 解析是手写简化版，复杂 EPUB 可能显示不完整
- 没有全文搜索、书签、进度同步等高级功能

---

## 总结

本项目把 EPUB 当作 **ZIP + XML + HTML** 的组合格式，用 Python 标准库解压和解析结构，用 Tkinter 做界面、Pillow 显示图片，自研了一套轻量 EPUB 阅读器，而非调用现成的 EPUB 解析库。
