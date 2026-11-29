/**
 * 只读仓库访问：支持 git 对象（不 checkout）与工作区文件两种模式。
 *
 * 来源：
 * - DSH 插件配置 `repos`（显式仓库）；
 * - 当前 workspaceRegistry 中的工作区路径（自动识别）。
 * 同一真实路径只保留第一次出现，来源标签据此显示。
 * 只依赖 Node 标准库：
 * - mode=git：`git ls-tree` / `git show` 读取指定 ref；
 * - mode=worktree：直接读磁盘，能看到未提交改动；
 * - 统一屏蔽敏感目录、敏感文件和二进制/超大文件。
 */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, join, normalize, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { firstHeading, markdownBlocks, withParts } from './markdown.js'

const run = promisify(execFile)
const GIT_TIMEOUT_MS = 30_000
/** 可读也可写的单文件上限（2MB）；`lib/write.js` 复用同一上限。 */
export const MAX_FILE_BYTES = 2 * 1024 * 1024
const FILE_CACHE_MS = 30_000
const DOC_CACHE_MS = 60_000

const EXCLUDED_DIRS = new Set([
  '.git', '.hg', '.svn', 'node_modules', '.go-build-cache', '.npm-cache', '.cache',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.venv', 'venv', '.toolchain', '.local',
  'dist', 'build', '.run', '.logs', '.xctl', '.go-tmp', '.gomodcache', '.gocache', '.npm',
  '.pnpm-store', '.yarn', 'vendor', 'backups',
])
const SENSITIVE_NAMES = new Set([
  '.env', '.env.local', '.env.production', '.git-credentials', '.npmrc', '.pypirc', '.netrc',
  'id_rsa', 'id_ed25519', 'id_ecdsa',
])
const SENSITIVE_SUFFIXES = ['.pem', '.key', '.p12', '.pfx', '.kdbx', '.jks', '.keystore', '.sqlite', '.db']
const SENSITIVE_DIRS = new Set(['.ssh', '.gnupg', '.dsh', 'credentials'])
/** 文档页可索引的纯文本扩展名；仍受敏感名、二进制探测与 2MB 上限约束。 */
const DOC_EXTS = new Set(['.md', '.markdown', '.json', '.yaml', '.yml', '.csv', '.txt', '.toml'])
/** 仓库列表页的逐文件状态上限：大仓库只返回概览，避免响应被撑爆。 */
const STATUS_MAX_ENTRIES = 50
const DIFF_STAT_MAX_LINES = 20

const LANG_BY_EXT = {
  '.py': 'python', '.go': 'go', '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.ts': 'typescript', '.tsx': 'tsx', '.vue': 'vue', '.php': 'php', '.sh': 'bash', '.bash': 'bash',
  '.zsh': 'bash', '.sql': 'sql', '.json': 'json', '.yml': 'yaml', '.yaml': 'yaml', '.toml': 'toml',
  '.ini': 'ini', '.conf': 'ini', '.md': 'markdown', '.css': 'css', '.html': 'html', '.xml': 'xml',
  '.rs': 'rust', '.java': 'java', '.c': 'c', '.h': 'c', '.cpp': 'cpp',
}

function expandHome(value) {
  const text = String(value || '')
  if (text === '~') return homedir()
  if (text.startsWith('~/')) return join(homedir(), text.slice(2))
  return text
}

function textOf(error) {
  return String(error && error.message ? error.message : error)
}

async function git(cwd, args, timeout = GIT_TIMEOUT_MS) {
  const { stdout } = await run('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, timeout, windowsHide: true })
  return stdout
}

/** 路径必须是仓库内相对路径；拒绝绝对路径、.. 与反斜杠。 */
export function cleanRel(raw) {
  let value = String(raw || '').replace(/\\/g, '/').trim()
  value = value.replace(/^\/+/, '')
  value = normalize(value).replace(new RegExp(`\\${sep}`, 'g'), '/')
  if (!value || value === '.') return ''
  if (value.startsWith('../') || value.includes('/../') || value === '..') throw new Error(`非法路径：${raw}`)
  return value
}

export function isSensitive(path) {
  const parts = String(path || '').split('/').filter(Boolean)
  if (parts.some(part => SENSITIVE_DIRS.has(part))) return true
  const name = (parts[parts.length - 1] || '').toLowerCase()
  if (SENSITIVE_NAMES.has(name)) return true
  return SENSITIVE_SUFFIXES.some(suffix => name.endsWith(suffix))
}

export function langFor(path) {
  const name = basename(path).toLowerCase()
  if (name === 'dockerfile') return 'dockerfile'
  return LANG_BY_EXT[extname(name).toLowerCase()] || ''
}

/** 目录下是否有 `.git`（判断 git 仓库）；导出给 `lib/code.js` 复用。 */
export function looksLikeGitRepo(repo) {
  return Boolean(repo && repo.path && existsSync(join(repo.path, '.git')))
}

/** 仓库是否带 `.git`（工作树模式的 git 仓库可撤销，单纯目录不可撤销）。 */
export function isGitRepo(repo) {
  return looksLikeGitRepo(repo)
}

function repoOf(raw) {
  const path = expandHome(raw.path)
  const exclude = Array.isArray(raw.exclude) ? raw.exclude.map(item => String(item).replace(/^\/+|\/+$/g, '')) : []
  return {
    id: String(raw.id || basename(path) || 'repo'),
    name: String(raw.name || raw.id || basename(path) || 'repo'),
    path,
    mode: raw.mode === 'git' ? 'git' : 'worktree',
    ref: String(raw.ref || ''),
    description: String(raw.description || ''),
    remote: String(raw.remote || ''),
    exclude,
    source: String(raw.source || 'configured'),
  }
}

/**
 * 读取仓库清单：DSH 显式配置 + workspace 自动识别。
 * 同一路径或同一 id 只保留第一次出现的条目。
 */
export async function loadRepos(config, workspaces = []) {
  const configured = (Array.isArray(config.repos) ? config.repos : []).map(repoOf).filter(repo => repo.id && repo.path)
  const repos = []
  const paths = new Set()
  const ids = new Set()
  for (const repo of [...configured, ...workspaces]) {
    if (ids.has(repo.id) || paths.has(resolve(repo.path))) continue
    ids.add(repo.id)
    paths.add(resolve(repo.path))
    repos.push(repo)
  }
  return repos
}

export function findRepo(repos, id) {
  return repos.find(repo => repo.id === id)
}

/** 仓库级排除前缀（插件配置 `repos[].exclude`）；读取与写入共用同一判定。 */
export function excluded(repo, path) {
  return repo.exclude.some(prefix => path === prefix || path.startsWith(`${prefix}/`))
}

/**
 * 解析仓库实际使用的提交：`ref` → `origin/main` → `HEAD` 依次尝试。
 * 导出给 `lib/code.js`（git 模式内容检索）复用，避免复制同一套回退顺序。
 */
export async function resolveRef(repo) {
  const candidate = (repo.ref || '').trim()
  for (const ref of [candidate, 'origin/main', 'HEAD']) {
    if (!ref) continue
    try {
      return (await git(repo.path, ['rev-parse', '--verify', `${ref}^{commit}`])).trim()
    } catch { /* 尝试下一个 */ }
  }
  throw new Error(`无法解析仓库 ref：${candidate || repo.path}`)
}

const fileCache = new Map()

/**
 * 失效某个仓库的文件清单缓存（文档索引缓存一并失效）。
 * 写盘/撤销后必须调用：否则新文件在缓存过期前一直查不到，树里看不到。
 */
export function clearFileCache(repo) {
  const prefix = `${repo.id}:${repo.mode}:${repo.ref}`
  for (const key of fileCache.keys()) {
    if (key === prefix) fileCache.delete(key)
  }
  for (const key of docsCache.keys()) {
    if (key === `${repo.id}:${repo.ref}`) docsCache.delete(key)
  }
}

/**
 * 写入前的文件元信息：磁盘 stat + 二进制探测。
 * `exists: false` 表示文件尚不存在（新建场景）；读取失败时抛错。
 */
export async function repoFileMeta(repo, path) {
  const info = await stat(join(repo.path, path))
  const raw = await readFile(join(repo.path, path))
  return { size: info.size, mtimeMs: info.mtimeMs, binary: raw.subarray(0, 8000).includes(0), exists: true }
}

/** 仓库根的真实绝对路径（解析符号链接），供写入前做物理越界校验。 */
export async function repoRealRoot(repo) {
  return realpath(resolve(repo.path))
}

/** 文件清单：git 模式读 ref 的 tree，工作区模式递归读磁盘并跳过缓存目录。 */
export async function listFiles(repo) {
  const cacheKey = `${repo.id}:${repo.mode}:${repo.ref}`
  const cached = fileCache.get(cacheKey)
  if (cached && Date.now() - cached.at < FILE_CACHE_MS) return cached.files
  let files
  if (repo.mode === 'git' && looksLikeGitRepo(repo)) {
    const ref = await resolveRef(repo)
    const out = await git(repo.path, ['ls-tree', '-r', '-z', '--name-only', ref])
    files = out.split('\0').filter(Boolean)
  } else {
    files = await walkWorktree(repo.path)
  }
  files = files
    .filter(path => !isSensitive(path) && !excluded(repo, path))
    .sort((left, right) => left.localeCompare(right))
  fileCache.set(cacheKey, { at: Date.now(), files })
  return files
}

async function walkWorktree(root) {
  const collected = []
  async function walk(dir, prefix) {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (EXCLUDED_DIRS.has(entry.name) || entry.isSymbolicLink()) continue
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(join(dir, entry.name), rel)
      else if (entry.isFile()) collected.push(rel)
    }
  }
  await walk(root, '')
  return collected
}

/**
 * 解析 `git status --porcelain=v1 -z`：返回逐文件状态（A/M/D/R/?? 等）。
 * `-z` 下重命名/复制会把原路径放在下一条记录，这里跳过，避免被计成独立改动。
 */
function parsePorcelain(raw) {
  const parts = String(raw || '').split('\0')
  const changes = []
  for (let index = 0; index < parts.length; index += 1) {
    const entry = parts[index]
    if (!entry || entry.length < 4) continue
    const code = entry.slice(0, 2).trim() || '??'
    const path = entry.slice(3)
    if (entry[0] === 'R' || entry[0] === 'C') index += 1
    changes.push({ code, path })
  }
  return changes
}

/** 截断 `git diff --stat` 输出：保留前若干文件行与最后一行汇总，避免整页被撑开。 */
function trimDiffStat(text) {
  const lines = String(text || '').split('\n').filter(Boolean)
  if (lines.length <= DIFF_STAT_MAX_LINES) return lines.join('\n')
  const summary = lines[lines.length - 1]
  const fileLines = lines.slice(0, -1)
  const keep = fileLines.slice(0, DIFF_STAT_MAX_LINES - 2)
  return [...keep, `…（省略 ${fileLines.length - keep.length} 个文件）`, summary].join('\n')
}

/** 仓库概况：分支、HEAD、最近提交、工作区改动数量与逐文件状态。 */
export async function repoInfo(repo) {
  const info = {
    id: repo.id, name: repo.name, path: repo.path, mode: repo.mode, ref: repo.ref,
    description: repo.description, remote: repo.remote, ok: false, error: '',
    source: repo.source || 'configured', git: looksLikeGitRepo(repo),
    branch: '', head: '', subject: '', when: '', updatedAt: '', dirty: 0, ahead: 0, behind: 0, commits: [],
    changes: [], changeTotal: 0, changesTruncated: false, diffStat: '',
  }
  if (!existsSync(repo.path)) {
    info.error = `路径不存在：${repo.path}`
    return info
  }
  if (!looksLikeGitRepo(repo)) {
    info.ok = true
    info.branch = repo.mode === 'worktree' ? '工作区' : '—'
    try { info.updatedAt = (await stat(repo.path)).mtime.toISOString() } catch { /* 读不到时间时为 0 */ }
    return info
  }
  try {
    info.ok = true
    info.branch = (await git(repo.path, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
    if (info.branch === 'HEAD' && repo.ref) info.branch = repo.ref
    const log = (await git(repo.path, ['log', '-1', '--format=%h%x1f%an%x1f%at%x1f%s'])).trim()
    if (log) {
      const [short, author, stamp, subject] = log.split('\x1f')
      info.head = short || ''
      info.author = author || ''
      info.subject = subject || ''
      const date = new Date(Number(stamp) * 1000)
      info.when = Number.isNaN(date.getTime()) ? '' : date.toISOString()
      info.updatedAt = info.when
    }
    if (repo.mode === 'worktree') {
      const status = await git(repo.path, ['status', '--porcelain=v1', '-z'])
      const changes = parsePorcelain(status)
      info.dirty = changes.length
      info.changeTotal = changes.length
      info.changes = changes.slice(0, STATUS_MAX_ENTRIES)
      info.changesTruncated = changes.length > info.changes.length
      // diff 摘要只覆盖已跟踪文件；未跟踪文件已在逐文件状态里，缺失不影响展示。
      try {
        info.diffStat = trimDiffStat(await git(repo.path, ['diff', '--stat'], 8000))
      } catch { info.diffStat = '' }
    }
    const commits = await git(repo.path, ['log', '-5', '--format=%h%x1f%an%x1f%at%x1f%s'])
    info.commits = commits.split('\n').filter(Boolean).map(line => {
      const [short, author, stamp, subject] = line.split('\x1f')
      return { short, author, at: new Date(Number(stamp) * 1000).toISOString(), subject }
    })
  } catch (error) {
    info.ok = false
    info.error = textOf(error)
    try { info.updatedAt = (await stat(repo.path)).mtime.toISOString() } catch { /* 读不到时间时为 0 */ }
  }
  return info
}

/**
 * 文档索引：仓库内所有 Markdown，只返回路径与首标题。
 * 传入 repoId 时只扫描该仓库，供文档页先选仓库、再按需加载目录树。
 */
const docsCache = new Map()

export async function docsIndex(repos, repoId = '') {
  const selected = repoId ? repos.filter(repo => repo.id === repoId) : repos
  const groups = []
  for (const repo of selected) {
    const cacheKey = `${repo.id}:${repo.ref}`
    const cached = docsCache.get(cacheKey)
    if (cached && Date.now() - cached.at < DOC_CACHE_MS) {
      groups.push({ repo: { id: repo.id, name: repo.name, description: repo.description }, docs: cached.docs })
      continue
    }
    const docs = []
    try {
      const files = await listFiles(repo)
      for (const path of files) {
        if (!DOC_EXTS.has(extname(path).toLowerCase())) continue
        const text = await readTextFile(repo, path, 8000)
        docs.push({ path, title: firstHeading(text) || basename(path) })
      }
    } catch { /* 单个仓库读取失败不影响其他仓库 */ }
    docsCache.set(cacheKey, { at: Date.now(), docs })
    groups.push({ repo: { id: repo.id, name: repo.name, description: repo.description }, docs })
  }
  return groups
}

/** 目录列表：只返回该层全部直接子项，目录在前；不分页。 */
export async function repoTree(repo, rawPath) {
  const path = cleanRel(rawPath)
  const files = await listFiles(repo)
  const prefix = path ? `${path}/` : ''
  const dirs = new Map()
  const entries = []
  for (const file of files) {
    if (!file.startsWith(prefix)) continue
    const rest = file.slice(prefix.length)
    if (!rest) continue
    const slash = rest.indexOf('/')
    if (slash >= 0) {
      const name = rest.slice(0, slash)
      if (!dirs.has(name)) dirs.set(name, { type: 'dir', name, path: `${prefix}${name}` })
    } else {
      entries.push({ type: 'file', name: rest, path: file, lang: langFor(file) })
    }
  }
  const all = [...[...dirs.values()].sort((a, b) => a.name.localeCompare(b.name)), ...entries.sort((a, b) => a.name.localeCompare(b.name))]
  return { path, entries: all, total: all.length }
}

async function fileSize(repo, path) {
  if (repo.mode === 'git' && looksLikeGitRepo(repo)) {
    try {
      const ref = await resolveRef(repo)
      return Number((await git(repo.path, ['cat-file', '-s', `${ref}:${path}`])).trim())
    } catch {
      return -1
    }
  }
  try {
    return (await stat(join(repo.path, path))).size
  } catch {
    return -1
  }
}

async function readBytes(repo, path) {
  if (repo.mode === 'git' && looksLikeGitRepo(repo)) {
    const ref = await resolveRef(repo)
    const { stdout } = await run('git', ['-C', repo.path, 'show', `${ref}:${path}`], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: GIT_TIMEOUT_MS })
    return stdout
  }
  const target = normalize(join(repo.path, path))
  const root = normalize(repo.path)
  if (target !== root && !target.startsWith(`${root}${sep}`)) throw new Error(`非法路径：${path}`)
  return readFile(target)
}

async function readTextFile(repo, path, limit = MAX_FILE_BYTES) {
  const size = await fileSize(repo, path)
  if (size < 0 || size > limit) return ''
  const raw = await readBytes(repo, path)
  if (raw.subarray(0, 8000).includes(0)) return ''
  return raw.toString('utf8')
}

/**
 * 读取文件内容；Markdown 返回已切好的块，其他文本返回源码。
 * 追加两个写路径需要的字段：
 * - `mtimeMs`：磁盘 mtime（git 对象模式无磁盘文件，给 0）；
 * - `editable`：浏览器端是否显示「编辑」——仅工作树模式、非敏感、非二进制、
 *   非超大、且在清单内（对已存在文件即等价于「可读」）时为 true。
 */
export async function repoBlob(repo, rawPath) {
  const path = cleanRel(rawPath)
  if (!path) throw new Error('缺少 path 参数')
  if (isSensitive(path) || excluded(repo, path)) throw new Error('该文件不可展示')
  const files = await listFiles(repo)
  if (!files.includes(path)) throw new Error(`文件不存在：${path}`)
  const size = await fileSize(repo, path)
  if (size < 0) throw new Error(`读取文件失败：${path}`)
  const disk = await diskMtime(repo, path)
  if (size > MAX_FILE_BYTES) return { path, size, mtimeMs: disk, editable: false, binary: false, tooLarge: true, text: '', blocks: [], lang: langFor(path) }
  const raw = await readBytes(repo, path)
  const binary = raw.subarray(0, 8000).includes(0)
  if (binary) return { path, size, mtimeMs: disk, editable: false, binary: true, tooLarge: false, text: '', blocks: [], lang: langFor(path) }
  const text = raw.toString('utf8')
  const isDoc = DOC_EXTS.has(extname(path).toLowerCase())
  return {
    path, size, mtimeMs: disk, editable: repo.mode === 'worktree', binary: false, tooLarge: false, lang: langFor(path), isDoc,
    // 文档也给 `text`：`blocks` 是渲染用的 AST，编辑态与「编辑源文」需要原始 Markdown。
    // （早期这里给空串，文档页点「编辑源文」会拿到空编辑器，保存即清空文件。）
    text: text,
    blocks: isDoc ? withParts(markdownBlocks(text)) : [],
  }
}

/**
 * 文件的磁盘 mtime：git 对象模式没有对应磁盘文件（内容来自 git 提交），恒为 0，
 * 浏览器端据此判定「不可原地写」；工作树模式取 `stat.mtimeMs`，读不到才回退 0。
 */
async function diskMtime(repo, path) {
  if (repo.mode !== 'worktree') return 0
  try {
    return (await stat(join(repo.path, path))).mtimeMs
  } catch {
    return 0
  }
}


/** 仓库列表页数据：只返回仓库元信息，不在列表阶段扫描会话日志。 */
export async function reposOverview(repos) {
  return Promise.all(repos.map(repoInfo))
}
