/**
 * DSH 会话目录：标题与类型。
 *
 * 标题不在 SessionHeader 里。DSH 的实时投影/持久化投影缓存可以在零日志
 * 读取下回答大部分标题；归档会话随后由 `lib/title-cache.js` 永久缓存。
 * 只有当前页中仍缺标题的会话才调用 `readTitleSnapshots`，绝不批量扫描
 * 历史日志。这里只读，不创建、不修改任何 Session。
 */

/** 会话类型：本插件不区分 SA 角色，统一按普通会话展示。 */
export function sessionKind() {
  return 'session'
}

function titleRecord(session) {
  return {
    id: session.id,
    title: String(session.title || ''),
    createdAt: Number(session.createdAt || 0),
    kind: session.kind || sessionKind(session.id),
    cwd: String(session.cwd || ''),
    archived: Boolean(session.archived),
  }
}


/**
 * 只为传入的当前页会话补标题：先查永久缓存，命中的会话不读日志；
 * 未命中的 id 去重后一次 `readTitleSnapshots`，成功结果写回永久缓存。
 * @param {object} ctx DSH Host 上下文
 * @param {Array<object>} sessions 当前页会话（原地补 title）
 * @param {object} cache SessionTitleCache 实例
 * @returns {Promise<{read:number,cached:number}>} 本次读日志与缓存命中的数量
 */
export async function hydrateSessionTitles(ctx, sessions, cache) {
  const items = (sessions || []).filter(session => session && session.id)
  if (items.length === 0) return { read: 0, cached: 0 }
  const ids = [...new Set(items.map(session => String(session.id)))]
  const known = cache && typeof cache.getMany === 'function' ? await cache.getMany(ids) : new Map()
  const pendingWrites = []
  const missing = []
  for (const session of items) {
    const id = String(session.id)
    const record = known.get(id)
    if (record && record.title) {
      session.title = String(record.title)
      continue
    }
    if (session.title) {
      pendingWrites.push(titleRecord(session))
      continue
    }
    missing.push(session)
  }

  const query = ctx.get('sessionQuery')
  let read = 0
  if (missing.length > 0 && query && typeof query.readTitleSnapshots === 'function') {
    const uniqueIds = [...new Set(missing.map(session => String(session.id)))]
    read = uniqueIds.length
    try {
      const results = await query.readTitleSnapshots(uniqueIds)
      const byId = new Map(missing.map(session => [String(session.id), session]))
      for (const result of results || []) {
        if (!result || result.status !== 'fulfilled' || !result.value || !result.value.title) continue
        const session = byId.get(String(result.sessionId))
        if (!session) continue
        session.title = String(result.value.title.title || '')
        if (session.title) pendingWrites.push(titleRecord(session))
      }
    } catch { /* 单次日志读取失败不阻塞列表，保留“未命名会话” */ }
  }

  if (cache && typeof cache.put === 'function' && pendingWrites.length > 0) {
    try { await cache.put(pendingWrites) } catch { /* 缓存写失败只告警 */ }
  }
  return { read, cached: items.length - missing.length }
}
