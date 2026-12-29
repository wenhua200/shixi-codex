import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';
import { ShixiClient, ShixiApiError } from '../sdk/shixi-client.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const snapshotPath = path.resolve(here, '..', 'data', 'official-skills.snapshot.json');
const indexPath = path.resolve(here, '..', '..', 'index.html');

async function start() {
  const store = openStore({ dbPath: ':memory:', snapshotPath });
  store.seedOfficialFromFile(snapshotPath);
  const server = createApp({ store, indexPath, adminToken: 'sdk-admin-secret' });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return { baseUrl, client: new ShixiClient({ baseUrl, adminToken: 'sdk-admin-secret' }), close: () => new Promise(resolve => server.close(resolve)) };
}

test('ShixiClient：健康检查、目录搜索与单条读取', async t => {
  const s = await start(); t.after(() => s.close());
  const health = await s.client.health();
  assert.equal(health.status, 'ok'); assert.equal(health.officialSkills, 91);
  const meta = await s.client.getOfficialSkillMeta();
  assert.equal(meta.skillCount, 91);
  const all = await s.client.listAllOfficialSkills();
  assert.equal(all.total, 91);
  const shields = await s.client.searchOfficialSkills({ q: '护盾' });
  assert.equal(shields.total, 4);
  const fireball = (await s.client.searchOfficialSkills({ q: '火球术', profession: '魔法师' })).items[0];
  assert.equal(fireball.name, '火球术');
  const one = await s.client.getOfficialSkill(fireball.id);
  assert.equal(one.id, fireball.id); assert.ok(one.rawText.includes('8d6'));
  await assert.rejects(() => s.client.getOfficialSkill('missing-skill'), error => error instanceof ShixiApiError && error.status === 404 && error.code === 'not_found');
});

test('ShixiClient：创建、派生、乐观锁冲突、原子技能与删除', async t => {
  const s = await start(); t.after(() => s.close());
  const created = await s.client.createCharacter({ profile: { name: 'SDK 测试员', cls: '魔法师', level: 4 } });
  assert.equal(created.revision, 1);
  const id = created.character.id;
  assert.equal((await s.client.listCharacters())[0].name, 'SDK 测试员');
  assert.equal((await s.client.listFullCharacters())[0].character.id, id);

  const current = (await s.client.getCharacter(id)).character;
  current.profile.name = 'SDK 测试员·已改';
  const updated = await s.client.updateCharacter(id, current, { baseRevision: 1 });
  assert.equal(updated.revision, 2);
  await assert.rejects(
    () => s.client.updateCharacter(id, current, { baseRevision: 1 }),
    error => error instanceof ShixiApiError && error.status === 409 && error.code === 'revision_conflict' && error.details.currentRevision === 2,
  );

  const fireball = (await s.client.searchOfficialSkills({ q: '火球术', profession: '魔法师' })).items[0];
  const added = await s.client.addOfficialSkill(id, fireball.id, { notes: '来自 SDK 测试', favorite: true });
  assert.equal(added.alreadyPresent, false); assert.equal(added.skill.name, '火球术'); assert.equal(added.skill.favorite, true); assert.ok(added.skill.notes.includes('来自 SDK 测试'));
  assert.equal(added.skill.professionCode, 'mofa'); assert.equal(added.skill.fields['释放难度'], '22'); assert.ok(added.skill.fields['效果'].includes('8d6')); assert.equal(added.skill.effect, undefined);
  const again = await s.client.addOfficialSkill(id, fireball.id);
  assert.equal(again.alreadyPresent, true); assert.equal(again.revision, added.revision);

  const manual = await s.client.addSkill(id, { name: 'SDK 手写技能', effect: '效果测试' });
  assert.equal(manual.skill.name, 'SDK 手写技能'); assert.equal(manual.revision, added.revision + 1);
  const removed = await s.client.removeSkill(id, manual.skill.id);
  assert.equal(removed.removed.name, 'SDK 手写技能'); assert.equal(removed.character.skills.length, 1);

  // Independent direct fetch writes must be visible to the SDK on its next read.
  await fetch(s.baseUrl + '/api/v1/characters/' + id + '/skills/official', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ officialSkillId: (await s.client.searchOfficialSkills({ q: '魔法护盾', profession: '魔法师' })).items.find(x => x.name === '魔法护盾').id }) });
  const fresh = await s.client.getCharacter(id);
  assert.equal(fresh.character.skills.length, 2); assert.ok(fresh.character.skills.some(x => x.name === '魔法护盾'));

  const derived = (await s.client.getDerived(id)).derived;
  assert.equal(derived.class, '魔法师'); assert.equal(derived.level, 4); assert.equal(derived.hp.total, 0);
  const cloned = await s.client.cloneCharacter(id, { name: 'SDK 副本' });
  assert.equal(cloned.character.profile.name, 'SDK 副本'); assert.notEqual(cloned.character.id, id);
  await s.client.deleteCharacter(cloned.character.id);
  await assert.rejects(() => s.client.getCharacter(cloned.character.id), error => error instanceof ShixiApiError && error.status === 404);
});

test('ShixiClient：官方技能同步方法的令牌错误与成功路径', async t => {
  const s = await start(); t.after(() => s.close());
  const wrong = new ShixiClient({ baseUrl: s.baseUrl, adminToken: 'wrong-token' });
  await assert.rejects(() => wrong.syncOfficialSkills({ kind: 'shixi-official-skills', schemaVersion: 1, skills: [] }), error => error instanceof ShixiApiError && error.status === 403);
  const snapshot = { kind: 'shixi-official-skills', schemaVersion: 1, source: { provider: 'sdk-test' }, skills: [{ id: 'sdk-only-one', name: 'SDK 唯一技能', profession: '测试', professionCode: 'test', tags: [], effect: '效果', rawText: 'SDK 唯一技能原文' }] };
  const synced = await s.client.syncOfficialSkills(snapshot, { adminToken: 'sdk-admin-secret' });
  assert.equal(synced.ok, true); assert.equal(synced.changed, true); assert.equal(synced.skillCount, 1);
  assert.equal((await s.client.searchOfficialSkills({ q: 'SDK 唯一' })).total, 1);
});
