# STATUS — dsh-workbench-panel

- 更新时间：2026-12-14
- 版本：`0.3.0`（DSH 0.3 兼容，待发布；`0.2.0` 未发布，随本版首次发布）
- 一句话：DSH 可看可改工作台，三页签查看工作区、Markdown 文档与仓库代码（面板不展示会话），支持仓库内搜索、语法高亮、单文件编辑（`writeEnabled`）与显式归档会话。
- 位置：`/home/zh/www/dsh-workbench-panel`；包名 `dsh-workbench-panel`；公开仓 <https://github.com/person-clouds/dsh-workbench-panel>。
- 计划：[`PLAN-dsh-workbench-panel-ide.md`](/home/zh/www/personalCloud/plans/doc/PLAN-dsh-workbench-panel-ide.md)、[`PLAN-dsh-workbench-panel.md`](/home/zh/www/personalCloud/plans/doc/PLAN-dsh-workbench-panel.md)、[`SPEC.md`](/home/zh/www/dsh-workbench-panel/SPEC.md)
- 兼容：DSH `0.2.2-rc.5` 与 `0.3.0-rc.2`。

## 2026-12-14 DSH 0.3 兼容（0.3.0）

- 0.3 移除 host `connection` 服务：`inject` 收窄为 `['webServer']`，来源校验改为可选读取 `ctx.get('connection')`，0.3 由路由默认 `auth: required` 兜底；补 0.3 用例。
- 双版本验证：0.3 灰度面板接口 200、面板正常；0.2 隔离加载新代码无回归；`npm test` 51/51。

## 0.2.0 能力

| 能力 | 状态 | 说明 |
|---|---|---|
| 工作区页 | 已实现 | `workspaceRegistry` 工作区卡片（路径/创建时间/git 标记），分页；**不展示会话**，无归档过滤与未分组桶 |
| 文档页 | 已实现 | `docRepos` 选择仓库，文档索引按需加载（`.md/.markdown/.json/.yaml/.yml/.csv/.txt/.toml`），目录逐层展开，blob 读正文；Markdown 顶部 `编辑源文` / `预览` 可改正文并保存，其他类型走只读代码视图 |
| 代码页 | 已实现 | 插件 `repos` + `workspaceRegistry` 仓库；文件树每层全部展示（不分页）、blob；`git` / `worktree` 模式；仓库卡片带逐文件 `git status`（上限 50）与 `git diff --stat` 摘要 |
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

## 2026-11-29 第 4 条整改完成（三页签定位 / 文档扩展 / 逐文件改动）

按 [`FIX-BACKLOG-dsh-plugins.md`](/home/zh/www/personalCloud/bugfix/FIX-BACKLOG-dsh-plugins.md) 第 4 条整改，已完成并验证。

- [x] `lib/repos.js`：`DOC_EXTS` 扩为 `.md/.markdown/.json/.yaml/.yml/.csv/.txt/.toml`；`repoInfo` 新增逐文件 `changes`（`git status --porcelain=v1 -z`，重命名跳过、上限 50 条）、`changeTotal`、`changesTruncated`、`diffStat`（截断 20 行保留汇总）；`repoBlob` 新增 `isDoc`；删除死代码 `repoSessionPage`、`REPO_SESSION_SORTS`、`repoSessionValue`、`repoContains`。
- [x] `lib/sessions.js`：删除死代码 `sessionCatalog` 及私有辅助 `recordFromSession`/`projectedTitle`（全仓已无引用）。
- [x] `client/view-docs-workspaces.js`：非 Markdown 文档改走只读 `CodeViewLines`（有 shiki tokens 高亮，无则纯文本），编辑入口只对 Markdown 开放。
- [x] `client/view-repos.js` + `client/theme.js`：仓库卡片展示逐文件状态（最多 8 条，超出按 `changesTruncated` 提示）与 `diffStat`。
- [x] `client/tokens.js` + `locale/{zh,en}.json`：新增 `docReadOnlyHint`/`changesTitle`/`changesTruncated`；`docFile`/`noDocs` 去掉 Markdown 专属措辞，三处字典保持一致（测试会校验）。
- [x] `test/repos.test.mjs`：文档索引预期纳入 `.txt`；新增 `repoInfo` 逐文件改动/`diffStat` 与非 git 仓库降级用例。
- [x] `client.js`：`npm run build:client` 重新生成。
- [x] 验证：`npm test` 50 例全绿；`node --check index.js/client.js` 与 `vm.Script` 语法检查通过；`./scripts/check.sh --repo dsh-workbench-panel` PASS。

已查证结论：

- `POST /dsh-workbench-panel/api/archive` **无外部调用方**（`dsh-workbench/index.js:401` 是旧仓独立端点，不调用本插件）。处置：保留端点、不新增会话 UI。

待完成（需用户环境）：

- [x] web profile 已装 link（`/home/zh/.dsh/profiles/web/package.json`）并重启 `dsh web`；三页签、搜索、高亮、编辑保存与 `☰ 文件` 面板已实测（2026-11-27 真机复验）；撤销、标签草稿等交互项尚未逐项复跑（计划 11-25「浏览器验收 17/17」已撤销，不作为证据）；
- [ ] 按 [`PUBLISHING.md`](/home/zh/www/dsh-workbench-panel/PUBLISHING.md) 发布 `0.2.0`（npm / GitHub Release / 市场条目同批），需用户执行 `npm publish`（2FA）；
- [x] npm 发布 `0.1.0`、`0.1.1`（2026-11-22，`npm view dsh-workbench-panel version` = `0.1.1`）；安装命令 `dsh plugin --profile web add dsh-workbench-panel`；
- [x] 建仓满 24 小时后按 `PUBLISHING.md` 提交市场 PR：<https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/18074>（2026-11-23，单文件 diff）。

## 2026-11-29 状态口径收口

按 [`FIX-BACKLOG-dsh-plugins.md`](/home/zh/www/personalCloud/bugfix/FIX-BACKLOG-dsh-plugins.md) 第 6 条收口：本包 0.2.0 代码与浏览器验收均已完成，STATUS 原先「本地开发中」的表述与 `PLAN-dsh-workbench-panel-ide.md` 的 `done` 不一致，现统一为「本地已实现、未发布」；剩余动作只有发布（需用户 2FA），不是开发未完成。
