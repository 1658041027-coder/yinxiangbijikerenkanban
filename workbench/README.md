# 个人工作台

印象笔记风格个人工作台：看板、日常记录、项目台账、问题库、知识库、题库与全局搜索。

提供 **网页版**（浏览器 + localStorage）与 **桌面版**（Electron + SQLite + 可选 Elasticsearch）。

## 网页版

```bash
cd workbench
npm install
npm run dev
```

浏览器打开：**http://localhost:5173**

数据保存在浏览器 **localStorage**（换浏览器或清缓存会丢失）。

## 桌面版

### 开发运行

```bash
npm install
npm run dev:desktop
```

或双击 **`start-desktop.bat`**（Windows）。

首次启动会在项目根目录创建 **`data/`**：

| 路径 | 说明 |
|------|------|
| `data/workbench.db` | SQLite 数据库 |
| `data/files/` | 知识库附件 |
| `data/elasticsearch/` | ES 数据（若启用） |

### 打包便携 exe（U 盘推荐）

```bash
npm run pack:usb
```

等同 `pack:exe:skip-es`：不含 Elasticsearch（约 150MB），**内置本地全文索引 + 免费离线 OCR**（Tesseract 简体中文），支持扫描版 PDF 内文搜索，数据全部在 U 盘 `data/`。

产物在 **`release/`**：

| 文件 | 说明 |
|------|------|
| `个人工作台-0.1.0-便携版.exe` | 单文件便携版 |
| `win-unpacked/个人工作台.exe` | **U 盘推荐**：启动更快 |

- 整个 `win-unpacked` 文件夹拷到 U 盘即可；**`data` 与程序同级**（库、附件、全文索引一体）
- 首次启动会自动建立搜索索引；也可在「搜索」页点 **重建索引**
- 完整版（含 ES）：`npm run pack:exe`（需先 `npm run build:es`）

### 网页版 vs 桌面版

| | 网页版 | 桌面版 |
|---|--------|--------|
| 存储 | localStorage | SQLite + 文件 |
| 知识库附件 | 浏览器内预览为主 | 复制到 `data/files` |
| 搜索 | 本地全文 | **本地索引 + OCR**（含扫描 PDF）；ES 可选增强 |
| 数据互通 | 否 | — |

## 功能概览

- **看板**：农历、天气、当日事项、试验台账入口
- **记录**：重要记事、任务、待办、会议
- **项目**：台账模块、自定义列、Excel 导入导出
- **问题库**：分类、Excel 导入导出
- **知识库**：文件夹、笔记、文件导入与高保真预览
- **题库**：分类与题目
- **搜索**：全文检索，结果可跳转到对应页面

## 构建命令

```bash
npm run build          # 仅前端（网页静态资源）
npm run build:electron # 编译 Electron 主进程
npm run pack:exe       # 前端 + Electron + 便携 exe
```
