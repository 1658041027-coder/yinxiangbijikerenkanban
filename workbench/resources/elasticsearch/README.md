# Elasticsearch 便携版（可选）

桌面版**不强制**依赖 Elasticsearch。未安装 ES 时，全局搜索会自动使用本地 SQLite 数据降级检索。

若需要 ES 全文检索（模糊匹配、高亮等），请按下列步骤配置：

## 1. 安装 Java

- 需要 **Java 17 或更高版本**（OpenJDK / Oracle JDK 均可）
- 在命令行执行 `java -version` 确认可用

## 2. 解压 Elasticsearch

1. 从 [Elastic 官网](https://www.elastic.co/downloads/elasticsearch) 下载 Windows zip 版（建议 8.x）
2. 将解压后的目录内容放到本目录，使路径类似：

```
resources/elasticsearch/
  bin/elasticsearch.bat
  config/
  lib/
  ...
```

## 3. 启动应用

- 开发：`npm run dev:desktop`
- 便携 exe：与 exe 同级的 `resources/elasticsearch/`（打包后请把 ES 放在 exe 旁的 `resources` 下）

应用会自动启动 ES，数据目录为 `data/elasticsearch/`（与数据库同级的 `data` 文件夹）。

## 4. 重连

顶栏显示「ES 未连接」时，可在「搜索」页点击 **重连 ES**。
