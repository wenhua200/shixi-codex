// 时隙卡册后端适配层：供 QQ 骰娘插件（OneBot 11 消息空间、Node.js 侧）调用的零依赖客户端。
// 覆盖角色、官方技能库与官方物品库（只读目录、原子加入角色背包/仓库）。
// 这里不包含任何 QQ 协议、骰点规则或玩家身份绑定；它只负责把 HTTP API 包成可读的方法。
//
// Node.js >= 18（使用内置 fetch / AbortSignal.timeout）。示例见 ../adapters/onebot11/README.md。

export class ShixiApiError extends Error {
  constructor(message, { status = 0, code = 'error', details = null, method = '', path = '' } = {}) {
    super(message);
    this.name = 'ShixiApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.method = method;
    this.path = path;
  }
}

function queryString(query) {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? '?' + text : '';
}

export class ShixiClient {
  /**
   * @param {{baseUrl?: string, adminToken?: string, timeoutMs?: number, fetchImpl?: typeof fetch}} options
   */
  constructor({ baseUrl = 'http://127.0.0.1:8787', adminToken = '', timeoutMs = 8000, fetchImpl = fetch } = {}) {
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.adminToken = adminToken;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  async request(path, { method = 'GET', body, admin = false, timeoutMs = this.timeoutMs, headers = {} } = {}) {
    const url = this.baseUrl + '/api/v1' + path;
    const init = { method, headers: { Accept: 'application/json', ...headers } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    if (admin && this.adminToken) init.headers['X-Shixi-Admin-Token'] = this.adminToken;
    if (timeoutMs > 0) init.signal = AbortSignal.timeout(timeoutMs);
    let response;
    try { response = await this.fetchImpl(url, init); }
    catch (error) {
      const timedOut = error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new ShixiApiError(timedOut ? `请求超时：${method} ${path}` : `无法连接角色卡后端：${method} ${path}`, { code: timedOut ? 'timeout' : 'network_error', method, path });
    }
    let payload = null;
    const text = await response.text();
    if (text) { try { payload = JSON.parse(text); } catch (error) { /* keep null */ } }
    if (!response.ok) {
      const info = payload && payload.error ? payload.error : {};
      throw new ShixiApiError(info.message || `HTTP ${response.status}`, { status: response.status, code: info.code || 'http_error', details: info, method, path });
    }
    return payload;
  }

  /** @returns {Promise<object>} 健康状态、角色数量、官方技能条数、目录指纹 */
  health() { return this.request('/health'); }

  /** @returns {Promise<object[]>} 角色摘要列表：id, name, revision, updatedAt, cls, level, skillCount … */
  async listCharacters() { return (await this.request('/characters')).characters; }

  /** @returns {Promise<Array<{character: object, revision: number, updatedAt: number}>>} 所有角色的完整 JSON */
  async listFullCharacters() { return (await this.request('/characters?full=1')).characters; }

  /** @returns {Promise<{character: object, revision: number, updatedAt: number}>} */
  getCharacter(id) { return this.request('/characters/' + encodeURIComponent(id)); }

  /** @returns {Promise<{characterId: string, revision: number, derived: object}>} 计算好的属性/当前与上限生命值、精神力等（hp/sp 用 current/max 显示；不掷骰） */
  getDerived(id) { return this.request('/characters/' + encodeURIComponent(id) + '/derived'); }

  /** @param {object} character 完整角色（可只给 profile 等部分字段，其余补默认值） */
  createCharacter(character) { return this.request('/characters', { method: 'POST', body: { character } }); }

  /**
   * @param {string} id
   * @param {object} character 完整角色（建议先 GET 修改后再 PUT）
   * @param {{baseRevision?: number}} [options] 带 baseRevision 可避免覆盖其他终端的新修改；冲突时抛 status=409 code=revision_conflict
   */
  updateCharacter(id, character, { baseRevision } = {}) {
    const body = { character };
    if (baseRevision !== undefined && baseRevision !== null) body.baseRevision = baseRevision;
    return this.request('/characters/' + encodeURIComponent(id), { method: 'PUT', body });
  }

  deleteCharacter(id) { return this.request('/characters/' + encodeURIComponent(id), { method: 'DELETE' }); }

  cloneCharacter(id, { name } = {}) {
    const body = {}; if (name !== undefined) body.name = name;
    return this.request('/characters/' + encodeURIComponent(id) + '/clone', { method: 'POST', body });
  }

  /** 原子追加一条手写技能。 */
  addSkill(id, skill) { return this.request('/characters/' + encodeURIComponent(id) + '/skills', { method: 'POST', body: { skill } }); }

  /** 原子地从官方技能库加入一条技能；重复调用幂等，alreadyPresent=true 时不会重复添加。 */
  addOfficialSkill(id, officialSkillId, { favorite = false, notes = '', extraTags = [] } = {}) {
    return this.request('/characters/' + encodeURIComponent(id) + '/skills/official', { method: 'POST', body: { officialSkillId, favorite, notes, extraTags } });
  }

  /** 删除角色技能表里的一条技能。 */
  removeSkill(id, skillId) { return this.request('/characters/' + encodeURIComponent(id) + '/skills/' + encodeURIComponent(skillId), { method: 'DELETE' }); }

  /**
   * 原子地把一条官方物品加入角色背包或仓库，生成一份可自由编辑的角色物品副本。
   * 同一官方物品已存在于任一位置时幂等返回 alreadyPresent=true，不会重复添加。
   * @param {'backpack'|'warehouse'} [options.location]
   */
  addOfficialItem(id, officialItemId, { location = 'backpack' } = {}) {
    return this.request('/characters/' + encodeURIComponent(id) + '/items/official', { method: 'POST', body: { officialItemId, location } });
  }

  /** 搜索官方技能。q 会用空格分隔多个关键词（同时满足）；profession 可为职业名或代码；tag 精确匹配特征。 */
  async searchOfficialSkills({ q = '', profession = '', tag = '', limit = 100, offset = 0 } = {}) {
    return this.request('/official-skills' + queryString({ q, profession, tag, limit, offset }));
  }

  async listAllOfficialSkills() {
    const items = [];
    let offset = 0;
    let total = 0;
    for (let page = 0; page < 100; page += 1) {
      const response = await this.searchOfficialSkills({ limit: 200, offset });
      total = response.total;
      items.push(...response.items);
      offset += response.items.length;
      if (!response.items.length || offset >= total) break;
    }
    return { total: items.length, items };
  }

  getOfficialSkill(id) { return this.request('/official-skills/' + encodeURIComponent(id)).then(payload => payload.skill); }
  getOfficialSkillMeta() { return this.request('/official-skills/meta').then(payload => payload.meta); }

  /** 把 build_official_snapshot.py 生成的完整 JSON 推送给后端（需要后端配置 SHIXI_ADMIN_TOKEN 时的管理令牌）。 */
  syncOfficialSkills(snapshot, { force = false, adminToken = this.adminToken, timeoutMs = 20000 } = {}) {
    const previous = this.adminToken;
    if (adminToken) this.adminToken = adminToken;
    return this.request('/admin/official-skills/sync', { method: 'POST', body: { snapshot, force }, admin: true, timeoutMs }).finally(() => { this.adminToken = previous; });
  }

  /** 搜索官方物品。q 多关键词 AND；sheet 可传子表名或代码；quality 精确匹配品质；priceStatus = current | legacy_era | non_monetary。 */
  searchOfficialItems({ q = '', sheet = '', quality = '', priceStatus = '', limit = 200, offset = 0 } = {}) {
    return this.request('/official-items' + queryString({ q, sheet, quality, priceStatus, limit, offset }));
  }

  async listAllOfficialItems() {
    const items = [];
    let offset = 0;
    let total = 0;
    for (let page = 0; page < 100; page += 1) {
      const response = await this.searchOfficialItems({ limit: 200, offset });
      total = response.total;
      items.push(...response.items);
      offset += response.items.length;
      if (!response.items.length || offset >= total) break;
    }
    return { total: items.length, items };
  }

  getOfficialItem(id) { return this.request('/official-items/' + encodeURIComponent(id)).then(payload => payload.item); }
  getOfficialItemMeta() { return this.request('/official-items/meta').then(payload => payload.meta); }

  /** 把 build_official_items_snapshot.py 生成的完整 JSON 推送给后端；沿用官方技能同步的管理令牌。 */
  syncOfficialItems(snapshot, { force = false, adminToken = this.adminToken, timeoutMs = 20000 } = {}) {
    const previous = this.adminToken;
    if (adminToken) this.adminToken = adminToken;
    return this.request('/admin/official-items/sync', { method: 'POST', body: { snapshot, force }, admin: true, timeoutMs }).finally(() => { this.adminToken = previous; });
  }
}

export default ShixiClient;
