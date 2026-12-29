import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';
import { ShixiClient, ShixiApiError } from '../sdk/shixi-client.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const itemsSnapshotPath = path.resolve(here, '..', 'data', 'official-items.snapshot.json');
const skillsSnapshotPath = path.resolve(here, '..', 'data', 'official-skills.snapshot.json');
const indexPath = path.resolve(here, '..', '..', 'index.html');
const ADMIN = 'items-admin-secret';

async function start() {
  const store = openStore({ dbPath: ':memory:' });
  store.seedOfficialFromFile(skillsSnapshotPath);
  store.seedOfficialItemsFromFile(itemsSnapshotPath);
  const server = createApp({ store, indexPath, adminToken: ADMIN });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return { baseUrl, store, server, client: new ShixiClient({ baseUrl, adminToken: ADMIN }), close: () => new Promise(resolve => server.close(resolve)) };
}

async function rawApi(baseUrl, method, route, body, headers = {}) {
  const response = await fetch(baseUrl + '/api/v1' + route, { method, headers: body !== undefined ? { 'Content-Type': 'application/json', ...headers } : headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

test('官方物品种子、价格状态与语义检索：旧价 10 / 售价 15 / 非货币 2', async t => {
  const s = await start(); t.after(() => s.close());
  const meta = await s.client.getOfficialItemMeta();
  assert.equal(meta.itemCount, 27);
  assert.deepEqual(meta.priceSummary, { current: 15, legacy_era: 10, non_monetary: 2 });
  assert.deepEqual(meta.pricePolicy.statuses.current, { label: '售价', shortLabel: '', description: '' });
  assert.deepEqual(meta.sheets.filter(x => x.count > 0).map(x => [x.name, x.count]), [['消耗品', 16], ['装备-防具', 5], ['装备-饰品', 2], ['装备-枪械', 2], ['装备-法器', 1], ['法术标志物', 1]]);
  assert.equal(meta.sheets.find(x => x.name === '通用模板').count, 0);
  assert.ok(meta.pricePolicy.statuses.legacy_era.description.includes('旧时代遗物'));
  assert.ok(meta.pricePolicy.statuses.legacy_era.description.includes('新价格'));
  assert.equal(s.store.stats().officialItems, 27);
  assert.equal(s.store.stats().officialSkills, 91);
  assert.equal(s.store.seedOfficialItemsFromFile(itemsSnapshotPath).changed, false);

  const all = s.store.listOfficialItems();
  assert.equal(all.length, 27);
  assert.equal(new Set(all.map(x => x.id)).size, 27);
  assert.equal(all.filter(x => x.price.comment).length, 10);
  for (const legacy of all.filter(x => x.price.status === 'legacy_era')) {
    assert.equal(legacy.kind, 'equipment');
    assert.match(legacy.price.comment.text, /旧价格.*新价格有待商议/);
    assert.ok(legacy.price.comment.author && legacy.price.comment.createdAt);
    assert.ok(['40', '400', '500', '45', '1200', '60', '50', '500', '5000', '80'].includes(legacy.price.amount));
  }
  // 其余条目是按「售价」展示的当前有效货币价：14 条消耗品货币价 + 法术标志物。
  const current = all.filter(x => x.price.status === 'current');
  assert.equal(current.length, 15);
  assert.equal(current.filter(x => x.sheetName === '消耗品').length, 14);
  assert.equal(current.find(x => x.sheetName === '法术标志物').name, '比萨斜塔的两枚铁球');
  // 价格按原表售价列照录。文档所有者后来把此单元格改为 1200，导入器没有特判或硬编码。
  const dyson = all.find(x => x.name.startsWith('戴森研究院'));
  assert.equal(dyson.price.raw, '1200时空币'); assert.equal(dyson.price.amount, '1200'); assert.equal(dyson.price.status, 'legacy_era');
  assert.equal(dyson.price.source.cell, 'D6'); assert.equal(dyson.price.source.cellValue, '1200时空币');
  assert.equal(dyson.price.correction, undefined); assert.equal(dyson.fields['售价'], '1200时空币');
  assert.ok(dyson.rawText.includes('1200时空币'));
});

test('价格解析：小数不丢精度、包装单位保留、非货币原文不倒推金额', async t => {
  const s = await start(); t.after(() => s.close());
  const all = s.store.listOfficialItems();
  const find = name => all.find(x => x.name === name);
  const fee = find('小还丹').price;
  assert.deepEqual({ raw: fee.raw, amount: fee.amount, per: fee.per, currency: fee.currency, status: fee.status }, { raw: '5时空币/一瓶10枚', amount: '5', per: '一瓶10枚', currency: '时空币', status: 'current' });
  assert.equal(find('另一种生命药水').price.amount, '1.1'); assert.equal(find('智慧之泉').price.amount, '1.5'); assert.equal(find('智障之泉').price.amount, '0.1');
  for (const name of ['药王金丹', '药王金丹-十年丹']) {
    const item = find(name); const price = item.price;
    assert.equal(price.kind, 'non_monetary'); assert.equal(price.status, 'non_monetary'); assert.equal(price.amount, null); assert.equal(price.currency, null);
    assert.match(price.raw, /有期徒刑.+（？）\/1枚/); assert.equal(price.per, '1枚'); assert.equal(price.comment, undefined);
  }
  assert.ok(find('药王金丹').price.raw.includes('三个月')); assert.ok(find('药王金丹-十年丹').price.raw.includes('六个月'));
  // 原始文本复制列并不总是带价格；导入器只把它当原文，不从其中另算一份价格。
  assert.ok(!find('小还丹').rawText.includes('售价'));
});

test('官方物品 API：多条件检索、分页、详情、错误参数', async t => {
  const s = await start(); t.after(() => s.close());
  let r = await rawApi(s.baseUrl, 'GET', '/official-items');
  assert.equal(r.status, 200); assert.equal(r.body.total, 27); assert.equal(r.body.items.length, 27);
  assert.equal(r.body.snapshot.priceSummary.legacy_era, 10); assert.equal(r.body.snapshot.itemCount, 27);
  r = await rawApi(s.baseUrl, 'GET', '/official-items?limit=5&offset=5'); assert.equal(r.status, 200); assert.equal(r.body.items.length, 5); assert.equal(r.body.total, 27); assert.equal(r.body.offset, 5);
  r = await rawApi(s.baseUrl, 'GET', '/official-items?sheet=' + encodeURIComponent('装备-枪械')); assert.equal(r.body.total, 2); assert.deepEqual(r.body.items.map(x => x.name), ['“巴雷特”', '“海姆”型重机炮']);
  r = await rawApi(s.baseUrl, 'GET', '/official-items?sheet=focuses'); assert.equal(r.body.total, 1); assert.equal(r.body.items[0].name, '双柄剑');
  r = await rawApi(s.baseUrl, 'GET', '/official-items?priceStatus=legacy_era'); assert.equal(r.body.total, 10); assert.ok(r.body.items.every(x => x.price.status === 'legacy_era'));
  r = await rawApi(s.baseUrl, 'GET', '/official-items?priceStatus=non_monetary'); assert.equal(r.body.total, 2);
  r = await rawApi(s.baseUrl, 'GET', '/official-items?priceStatus=current&sheet=consumables'); assert.equal(r.body.total, 14);
  r = await rawApi(s.baseUrl, 'GET', '/official-items?q=' + encodeURIComponent('旧价格')); assert.equal(r.body.total, 10, 'legacy status is searchable');
  r = await rawApi(s.baseUrl, 'GET', '/official-items?q=' + encodeURIComponent('戴森 1200')); assert.equal(r.body.total, 1, 'multi-keyword AND searches across name and current price text');
  r = await rawApi(s.baseUrl, 'GET', '/official-items?q=' + encodeURIComponent('戴森 不存在的词')); assert.equal(r.body.total, 0);
  r = await rawApi(s.baseUrl, 'GET', '/official-items?q=' + encodeURIComponent('戴森')); assert.equal(r.body.total, 1); assert.equal(r.body.items[0].price.raw, '1200时空币');
  r = await rawApi(s.baseUrl, 'GET', '/official-items?q=' + encodeURIComponent('有期徒刑')); assert.equal(r.body.total, 2);
  r = await rawApi(s.baseUrl, 'GET', '/official-items?quality=' + encodeURIComponent('蓝色顶级')); assert.equal(r.body.total, 1); assert.equal(r.body.items[0].name, '“海姆”型重机炮');
  r = await rawApi(s.baseUrl, 'GET', '/official-items/' + encodeURIComponent('armor-07ba82d121')); assert.equal(r.status, 200); assert.equal(r.body.item.name.startsWith('戴森研究院'), true);
  r = await rawApi(s.baseUrl, 'GET', '/official-items/no-such-item'); assert.equal(r.status, 404); assert.equal(r.body.error.code, 'not_found');
  r = await rawApi(s.baseUrl, 'GET', '/official-items?priceStatus=free'); assert.equal(r.status, 400); assert.equal(r.body.error.code, 'bad_request');
  r = await rawApi(s.baseUrl, 'GET', '/official-items?limit=0'); assert.equal(r.status, 400);
  r = await rawApi(s.baseUrl, 'POST', '/official-items', {}); assert.equal(r.status, 405);
});

test('角色加入官方物品：原子写入、价格说明、幂等、无效输入不污染角色', async t => {
  const s = await start(); t.after(() => s.close());
  const c = s.client;
  const created = await c.createCharacter({ profile: { name: '物品测试员', cls: '魔法师', level: 4 } });
  const id = created.character.id;
  const all = await c.listAllOfficialItems(); assert.equal(all.total, 27); assert.equal(all.items.length, 27);
  const find = name => all.items.find(x => x.name === name);
  const pill = find('小还丹'), armor = all.items.find(x => x.name.startsWith('戴森研究院')), strange = find('药王金丹');

  const first = await c.addOfficialItem(id, pill.id, { location: 'backpack' });
  assert.equal(first.alreadyPresent, false); assert.equal(first.location, 'backpack'); assert.equal(first.revision, 2); assert.equal(first.item.officialItemId, pill.id); assert.equal(first.item.name, '小还丹');
  assert.ok(first.item.description.includes('售价：5时空币/一瓶10枚'));
  assert.ok(!first.item.description.includes('新时代'));
  assert.ok(first.item.description.includes('服用后恢复1点气')); assert.ok(first.item.description.includes('来源：腾讯文档《物品列表》· 消耗品'));
  assert.equal(first.character.inventory.backpack.length, 1);

  const dup = await c.addOfficialItem(id, pill.id, { location: 'warehouse' });
  assert.equal(dup.alreadyPresent, true); assert.equal(dup.existingLocation, 'backpack'); assert.equal(dup.revision, 2); assert.equal(dup.character.inventory.warehouse.length, 0); assert.equal(dup.item.id, first.item.id);

  const legacy = await c.addOfficialItem(id, armor.id, { location: 'warehouse' });
  assert.equal(legacy.alreadyPresent, false); assert.equal(legacy.location, 'warehouse'); assert.equal(legacy.item.officialItemId, armor.id);
  assert.ok(legacy.item.description.includes('官方标价（旧时代标价 · 新价格有待商议）：1200时空币'));
  assert.ok(legacy.item.description.includes('旧时代遗物')); assert.ok(legacy.item.description.includes('新价格')); assert.ok(legacy.item.description.includes('不代表现价'));
  assert.ok(!/(?<!\d)200时空币/.test(legacy.item.description), 'inventory copy uses the updated price column snapshot, not a stale old price');
  assert.ok(!legacy.item.description.includes('新时代'));

  const odd = await c.addOfficialItem(id, strange.id);
  assert.equal(odd.alreadyPresent, false); assert.ok(odd.item.description.includes('官方标价（非卖品 · 非货币标价）：有期徒刑三个月（？）/1枚'));
  assert.ok(odd.item.description.includes('不参与任何金额计算')); assert.ok(odd.item.description.includes('非货币金额')); assert.ok(odd.item.description.includes('获得力量、敏捷、体质三项属性'));
  const current = await c.getCharacter(id); assert.equal(current.revision, 4);
  assert.deepEqual(current.character.inventory.backpack.map(x => x.officialItemId), [pill.id, strange.id]);
  assert.deepEqual(current.character.inventory.warehouse.map(x => x.officialItemId), [armor.id]);
  // 旧角色/整卡 PUT 的规范化必须保留官方来源 id。
  current.character.inventory.backpack[0].name = '小还丹 · 我的备注';
  const updated = await c.updateCharacter(id, current.character, { baseRevision: current.revision });
  assert.equal(updated.revision, 5); assert.equal(updated.character.inventory.backpack[0].officialItemId, pill.id); assert.equal(updated.character.inventory.warehouse[0].officialItemId, armor.id);

  const before = (await c.getCharacter(id)).revision;
  await assert.rejects(() => c.addOfficialItem(id, 'not-an-item'), error => error instanceof ShixiApiError && error.status === 404 && error.code === 'not_found');
  await assert.rejects(() => c.addOfficialItem(id, pill.id, { location: 'pocket' }), error => error instanceof ShixiApiError && error.status === 400 && error.code === 'bad_request');
  const r = await rawApi(s.baseUrl, 'POST', `/characters/${id}/items/official`, {}); assert.equal(r.status, 400);
  assert.equal((await c.getCharacter(id)).revision, before);
});

test('官方物品管理同步：令牌保护、哈希不变不重写、无效快照不破坏现有目录', async t => {
  const s = await start(); t.after(() => s.close());
  const wrong = new ShixiClient({ baseUrl: s.baseUrl, adminToken: 'wrong' });
  await assert.rejects(() => wrong.syncOfficialItems({ kind: 'bad' }), error => error instanceof ShixiApiError && error.status === 403);
  const bad = await rawApi(s.baseUrl, 'POST', '/admin/official-items/sync', { kind: 'shixi-official-items', schemaVersion: 1, items: [{ id: 'x', name: 'x', price: { raw: '1时空币', kind: 'currency', status: 'invented', amount: '1' } }] }, { 'X-Shixi-Admin-Token': ADMIN });
  assert.equal(bad.status, 400); assert.equal(s.store.listOfficialItems().length, 27);
  const snapshot = JSON.parse((await import('node:fs')).readFileSync(itemsSnapshotPath, 'utf8').replace(/^\uFEFF/, ''));
  const changedSnapshot = structuredClone(snapshot); changedSnapshot.items = [structuredClone(snapshot.items[0])]; changedSnapshot.items[0].name = '小还丹·更新版'; changedSnapshot.contentSha256 = 'a'.repeat(64);
  const changed = await s.client.syncOfficialItems(changedSnapshot); assert.equal(changed.ok, true); assert.equal(changed.changed, true); assert.equal(changed.itemCount, 1);
  assert.equal(s.store.listOfficialItems()[0].name, '小还丹·更新版');
  const same = await s.client.syncOfficialItems(changedSnapshot); assert.equal(same.changed, false); assert.equal(same.itemCount, 1);
  const syncedHealth = await s.client.health(); assert.equal(syncedHealth.officialItems, 1);
  // 复原完整目录供同一用例后续断言整洁。
  const restored = await s.client.syncOfficialItems(snapshot, { force: true }); assert.equal(restored.changed, true); assert.equal(s.store.listOfficialItems().length, 27);
});

test('ShixiClient：物品目录、加入背包/仓库与健康检查', async t => {
  const s = await start(); t.after(() => s.close());
  const health = await s.client.health(); assert.equal(health.officialItems, 27); assert.equal(health.officialSkills, 91); assert.match(health.officialItemsContentSha256, /^[a-f0-9]{64}$/);
  const meta = await s.client.getOfficialItemMeta(); assert.equal(meta.itemCount, 27);
  const one = await s.client.getOfficialItem('armor-07ba82d121'); assert.equal(one.price.status, 'legacy_era');
  const created = await s.client.createCharacter({ profile: { name: 'SDK 物品测试' } });
  const loot = await s.client.searchOfficialItems({ q: '生命药水', priceStatus: 'current' }); assert.ok(loot.total >= 2);
  const potion = loot.items.find(x => x.name === '生命药水');
  const added = await s.client.addOfficialItem(created.character.id, potion.id, { location: 'backpack' }); assert.equal(added.item.officialItemId, potion.id); assert.ok(added.item.description.includes('1时空币/1瓶'));
  const again = await s.client.addOfficialItem(created.character.id, potion.id); assert.equal(again.alreadyPresent, true); assert.equal(again.existingLocation, 'backpack');
  const filtered = await s.client.searchOfficialItems({ sheet: '装备-饰品' }); assert.equal(filtered.total, 2);
  await assert.rejects(() => s.client.getOfficialItem('missing-item'), error => error instanceof ShixiApiError && error.status === 404);
});

test('官方物品加入行囊：结构化字段、价格状态与独立栏目', async t => {
  const s = await start(); t.after(() => s.close());
  const created = await s.client.createCharacter({ profile: { name: '结构化物品测试员', cls: '科技战士', level: 3 } });
  const id = created.character.id;
  const all = await s.client.listAllOfficialItems();
  const pill = all.items.find(item => item.name === '小还丹');
  const barrett = all.items.find(item => item.name === '“巴雷特”');
  const armor = all.items.find(item => item.name.startsWith('戴森研究院'));
  assert.ok(pill && barrett && armor, '官方快照应包含小还丹、巴雷特与戴森研究院防具');
  const fieldsOf = item => Object.fromEntries(item.fields.map(field => [field.key, field.value]));

  const pillAdded = await s.client.addOfficialItem(id, pill.id, { location: 'backpack' });
  assert.equal(pillAdded.item.formatCode, 'consumables');
  assert.equal(pillAdded.item.quality, '绿色');
  assert.equal(pillAdded.item.type, '丹药');
  assert.equal(pillAdded.item.price, '5时空币/一瓶10枚');
  assert.equal(pillAdded.item.priceStatus, 'current');
  assert.equal(pillAdded.item.quantity, 1);
  assert.equal(pillAdded.item.effect, '服用后恢复1点气');
  assert.ok(pillAdded.item.effect.includes('恢复1点气'));
  assert.equal(pillAdded.item.officialItemId, pill.id);
  assert.deepEqual(pillAdded.item.fields, []);
  assert.ok(pillAdded.item.description.includes('【小还丹】'));
  assert.ok(pillAdded.item.description.includes('售价：5时空币/一瓶10枚'));
  assert.ok(pillAdded.item.description.includes('服用后恢复1点气'));
  assert.ok(pillAdded.item.description.includes('来源：腾讯文档《物品列表》· 消耗品'));

  const gunAdded = await s.client.addOfficialItem(id, barrett.id, { location: 'backpack' });
  assert.equal(gunAdded.item.formatCode, 'firearms');
  assert.equal(gunAdded.item.priceStatus, 'legacy_era');
  assert.equal(gunAdded.item.price, '500时空币');
  assert.equal(gunAdded.item.quality, '绿色顶级');
  assert.equal(gunAdded.item.type, '枪械·狙击枪');
  const gunFields = fieldsOf(gunAdded.item);
  assert.deepEqual(Object.keys(gunFields), ['专精需求', '基础命中率', '伤害', '装弹量', '射程']);
  assert.equal(gunFields['专精需求'], '步枪专精');
  assert.equal(gunFields['基础命中率'], '70％');
  assert.equal(gunFields['伤害'], '3d100');
  assert.equal(gunFields['装弹量'], '15');
  assert.ok(gunFields['射程'].includes('3000'));
  assert.ok(gunAdded.item.description.includes('伤害：3d100'));
  assert.ok(gunAdded.item.description.includes('装弹量：15'));
  assert.ok(gunAdded.item.description.includes('射程：3000'));

  const armorAdded = await s.client.addOfficialItem(id, armor.id, { location: 'warehouse' });
  assert.equal(armorAdded.item.formatCode, 'armor');
  assert.equal(armorAdded.item.priceStatus, 'legacy_era');
  assert.equal(armorAdded.item.price, '1200时空币');
  assert.equal(armorAdded.item.quality, '蓝色');
  assert.equal(armorAdded.item.type, '柔软防具·轻型');
  const armorFields = fieldsOf(armorAdded.item);
  assert.ok(Object.prototype.hasOwnProperty.call(armorFields, '增益'), '戴森防具应带出独立「增益」栏目');
  assert.equal(armorFields['增益'], '敏捷+20，体质+20，力量+10，移动速度上升，长时间运动时体力消耗减少');
  assert.ok(armorAdded.item.description.includes('增益：敏捷+20'));

  const lightArmor = all.items.find(item => item.name === '百兵九品轻甲');
  const lightArmorAdded = await s.client.addOfficialItem(id, lightArmor.id, { location: 'warehouse' });
  const lightArmorFields = fieldsOf(lightArmorAdded.item);
  assert.equal(lightArmorAdded.item.formatCode, 'armor');
  assert.equal(lightArmorFields['装备条件'], '力量7，体质7');
  assert.equal(lightArmorFields['增益'], '护甲+40，力量+2');
  assert.ok(Object.prototype.hasOwnProperty.call(lightArmorFields, '弱点率'));

  const persisted = await s.client.getCharacter(id);
  assert.deepEqual(persisted.character.inventory.backpack.map(item => item.id), [pillAdded.item.id, gunAdded.item.id]);
  assert.equal(persisted.character.inventory.warehouse.length, 2);
  assert.equal(persisted.character.inventory.warehouse[0].id, armorAdded.item.id);
  assert.equal(persisted.character.inventory.warehouse[1].id, lightArmorAdded.item.id);
  assert.deepEqual(fieldsOf(persisted.character.inventory.warehouse[0]), armorFields);
  assert.equal(persisted.character.inventory.backpack[0].formatCode, 'consumables');
  assert.equal(persisted.character.inventory.backpack[1].priceStatus, 'legacy_era');
});

test('结构化自建物品通过 PUT/GET 往返并正确计入行囊数量', async t => {
  const s = await start(); t.after(() => s.close());
  const c = s.client;
  const created = await c.createCharacter({ profile: { name: '自建物品测试员', cls: '秘器师', level: 2 } });
  const id = created.character.id;
  const current = await c.getCharacter(id);

  const customItem = {
    id: 'custom_item_1',
    name: '星尘药瓶',
    description: '',
    formatCode: 'fmt_star_bottle',
    quantity: 3,
    unit: '瓶',
    quality: '紫色',
    type: '药剂',
    price: '面议',
    summary: '',
    effect: '恢复2点气与1点生命',
    notes: '自建物品备注',
    fields: [
      { key: '配方', value: '星尘' },
      { key: '剂量', value: '每次半瓶' },
      { key: '禁忌', value: '' },
    ],
    priceStatus: 'non_monetary',
    priceNote: '自建价格说明',
    sourceNote: '自建来源',
  };
  const effectOnlyItem = {
    id: 'effect_only_1',
    name: '',
    description: '',
    formatCode: 'general',
    quantity: 1,
    unit: '',
    quality: '',
    type: '',
    price: '',
    summary: '',
    effect: '仅有效果也能计入行囊',
    notes: '',
    fields: [],
  };
  const blankItem = {
    id: 'blank_item_1',
    name: '',
    description: '',
    formatCode: 'general',
    quantity: 1,
    unit: '',
    quality: '',
    type: '',
    price: '',
    summary: '',
    effect: '',
    notes: '',
    fields: [],
  };

  current.character.inventory.backpack = [customItem, effectOnlyItem, blankItem];
  current.character.itemFormats = [
    { id: 'fmt_star_bottle', name: '星尘药瓶格式', fields: ['配方', '剂量', '禁忌'] },
  ];

  const updated = await c.updateCharacter(id, current.character, { baseRevision: current.revision });
  assert.equal(updated.revision, current.revision + 1);
  assert.deepEqual(updated.character.itemFormats, current.character.itemFormats);
  assert.deepEqual(updated.character.inventory.backpack, [customItem, effectOnlyItem, blankItem]);

  const fetched = await c.getCharacter(id);
  assert.equal(fetched.revision, updated.revision);
  assert.deepEqual(fetched.character.itemFormats, current.character.itemFormats);
  assert.deepEqual(fetched.character.inventory.backpack, [customItem, effectOnlyItem, blankItem]);
  const persistedItem = fetched.character.inventory.backpack[0];
  assert.equal(persistedItem.description, '');
  assert.equal(persistedItem.effect, '恢复2点气与1点生命');
  assert.equal(persistedItem.formatCode, 'fmt_star_bottle');
  assert.equal(persistedItem.quantity, 3);
  assert.equal(persistedItem.unit, '瓶');
  assert.deepEqual(persistedItem.fields, [
    { key: '配方', value: '星尘' },
    { key: '剂量', value: '每次半瓶' },
    { key: '禁忌', value: '' },
  ]);
  assert.equal(fetched.character.inventory.backpack[1].description, '');
  assert.equal(fetched.character.inventory.backpack[1].effect, '仅有效果也能计入行囊');

  const derived = await rawApi(s.baseUrl, 'GET', `/characters/${id}/derived`);
  assert.equal(derived.status, 200);
  assert.equal(derived.body.derived.counts.backpack, 2, '仅有效果的物品应计数，完全空白物品不计数');
});
