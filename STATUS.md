# STATUS — dsh-workbench-panel

- 更新时间：2026-11-27
- 版本：`0.2.0`（本地开发中，按 `PLAN-dsh-workbench-panel-ide.md` 实施；npm `latest` 仍是只读的 `0.1.1`，发版由用户确认后执行）
- 一句话：DSH 可看可改工作台，三页签查看工作区、Markdown 文档与仓库代码（面板不展示会话），支持仓库内搜索、语法高亮、单文件编辑（`writeEnabled`）与显式归档会话。
- 位置：`/home/zh/www/dsh-workbench-panel`；包名 `dsh-workbench-panel`；公开仓 <https://github.com/person-clouds/dsh-workbench-panel>。
- 计划：[`PLAN-dsh-workbench-panel-ide.md`](/home/zh/www/personalCloud/plans/doc/PLAN-dsh-workbench-panel-ide.md)、[`PLAN-dsh-workbench-panel.md`](/home/zh/www/personalCloud/plans/doc/PLAN-dsh-workbench-panel.md)、[`SPEC.md`](/home/zh/www/dsh-workbench-panel/SPEC.md)

## 0.2.0 能力

| 能力 | 状态 | 说明 |
|---|---|---|
| 工作区页 | 已实现 | `workspaceRegistry` 工作区卡片（路径/创建时间/git 标记），分页；**不展示会话**，无归档过滤与未分组桶 |
| 文档页 | 已实现 | `docRepos` 选择仓库，Markdown 索引按需加载，目录逐层展开，blob 读正文；顶部 `编辑源文` / `预览` 可改 Markdown 正文并保存 |
| 代码页 | 已实现 | 插件 `repos` + `workspaceRegistry` 仓库；文件树每层全部展示（不分页）、blob；`git` / `worktree` 模式 |
| 显式归档 | 已实现 | `POST /dsh-workbench-panel/api/archive`；调 `archiveSession(..., { stopActivity: true })`，幂等 |
| 搜索 / 高亮 | 已实现 | `view=search` 文件名/内容检索；`blob.tokens` 复用 DSH shiki 与主题令牌，启动时预载 59 个语法块（21 种语言，`dockerfile` 无块回退纯文本） |
| 单文件编辑 | 已实现 | `POST /api/write`（`mtimeMs` 乐观锁、原子替换）与 `/api/revert`（`git checkout --`）；`writeEnabled` 默认 `true`；叠层编辑器（透明 `<textarea>` + 高亮 `<pre>` + 行号） |
| 文件切换 | 已实现 | `☰ 文件` 浮动面板（悬停/钉住、`Alt+1`）+ 打开标签条（≤8，保留草稿与光标） |
| Host 读接口 | 已实现 | `view=workspaces\|docRepos\|docs\|repos\|tree\|blob\|search`（`sessions`/`repoSessions` 已下线；`tree` 不分页） |
| 进程内缓存 | 已实现 | `cacheSeconds` 默认 10 秒，不落盘 |
| 去 SA 化 | 已实现 | 无 SA 数据库、工单/控制视图、SA 代理、后台 fetch/清理循环 |

`repos` 配置项：`id`、`name`、`path`、`mode=git|worktree`、`ref`、`description`、`remote`、`exclude`；`writeEnabled` 默认 `true`（`false` 即只读档）；`dshHome` 默认 `$DSH_HOME` 或 `~/.dsh`。

## 未做 / 不在本包

| 项 | 说明 |
|---|---|
| SA 工单、SA 控制、保留期清理 | 不在本包；旧仓 `dsh-workbench` 原样存档 |
| TODO 标题、`/ok` | 已迁到 `dsh-workflow-shortcuts` 0.3.0 |
| 后台 fetch / 自动清理 | 明确不做，无定时循环 |
| 旧仓配置自动迁移 | 不做；新包新 id，重新配置 |
| 市场 PR | 已提交 [awesome-dsh-plugin#18074](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/18074)（单文件 `data/plugins/person-clouds__dsh-workbench-panel.yml`，2026-11-23）；合并交由市场维护者 |

## 验收

```bash
npm run build:client
node --check index.js
node --check client.js
node -e "new (require('vm').Script)(require('fs').readFileSync('client.js','utf8'))"
npm test
npm_config_cache=/tmp/npm-cache npm pack --dry-run
cd /home/zh/www && ./scripts/check.sh --repo dsh-workbench-panel
```

## 进行中（2026-11-29，未提交）

按 [`FIX-BACKLOG-dsh-plugins.md`](/home/zh/www/personalCloud/bugfix/FIX-BACKLOG-dsh-plugins.md) 第 4 条整改，工作区有未提交改动；上一轮因单轮步数硬线中断，**仓库当前未通过完整验证**。

已完成：

- `lib/repos.js`：`DOC_EXTS` 扩为 `.md/.markdown/.json/.yaml/.yml/.csv/.txt/.toml`；`repoInfo` 新增逐文件 `changes`（`git status --porcelain=v1 -z`，重命名跳过、上限 50 条）、`changeTotal`、`changesTruncated`、`diffStat`（`git diff --stat`，截断 20 行并保留汇总）；删除死代码 `repoSessionPage`、`REPO_SESSION_SORTS`、`repoSessionValue`、`repoContains`。
- `lib/sessions.js`：删除死代码 `sessionCatalog` 及私有辅助 `recordFromSession`/`projectedTitle`（全仓已无引用；`lib/list.js` 的 `matchesArchived` 保留）。
- `package.json`：`description` 改为「三页签查看工作区、仓库改动与文档内容…逐文件 git 状态与 diff 摘要」。
- `client/view-docs-workspaces.js`：非 Markdown 预览改走只读 `CodeViewLines`。

待完成（下一步按此顺序）：

- [ ] 核对 `client/view-docs-workspaces.js:152` 的 badge 条件与 `:173` 附近括号（上轮 edit 被中断，**可能有语法错误**）；
- [ ] `client/view-repos.js` 的 `RepoCard` 展示逐文件 status 与 `diffStat`，遵守 `changesTruncated` 提示；
- [ ] `client/tokens.js` + `locale/zh.json` + `locale/en.json` 三处同步新增 `docReadOnlyHint`/`changesTitle`/`changesTruncated`，`docFile`/`noDocs` 去掉 Markdown 专属措辞；
- [ ] `test/repos.test.mjs` 更新 `docsIndex` 预期（`.txt`/`.json` 入索引），新增 `changes`/`diffStat` 与无 git 降级用例；
- [ ] `npm run build:client` 重新生成仓根 `client.js`（禁手改）；
- [ ] 三页签定位写进 `README.md`、`README.en.md`；本文件 `0.2.0 能力` 表同步；
- [ ] 跑 `npm test` 与 `cd /home/zh/www && ./scripts/check.sh --repo dsh-workbench-panel`，通过后再提交。

已查证结论：

- `POST /dsh-workbench-panel/api/archive` **无外部调用方**（`dsh-workbench/index.js:401` 是旧仓独立端点，不调用本插件）。处置：保留端点，不新增会话 UI。

待完成（需用户环境）：

- [ ] web profile 安装 link 并重启 `dsh web`，实测三页签、搜索、高亮、编辑保存/撤销与 `☰ 文件` 面板；
- [ ] 本机灰度观察 1 天后，按 [`PUBLISHING.md`](/home/zh/www/dsh-workbench-panel/PUBLISHING.md) 发布 `0.2.0`（npm / GitHub Release / 市场条目同批）；
- [x] npm 发布 `0.1.0`、`0.1.1`（2026-11-22，`npm view dsh-workbench-panel version` = `0.1.1`）；安装命令 `dsh plugin --profile web add dsh-workbench-panel`；
- [x] 建仓满 24 小时后按 `PUBLISHING.md` 提交市场 PR：<https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/18074>（2026-11-23，单文件 diff）。
