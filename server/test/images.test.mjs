import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/store.mjs';
import { createApp } from '../src/app.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const indexPath = path.resolve(here, '..', '..', 'index.html');

// 最小合法 1×1 图片样本：PNG、WebP、JPEG。
const PNG_1X1_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const AVATAR_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=';
const WEBP_1X1_BASE64 = 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
const JPEG_1X1_BASE64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EH//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EH//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EH//2Q==';

const PNG_DATA_URL = `data:image/png;base64,${PNG_1X1_BASE64}`;
const AVATAR_PNG_DATA_URL = `data:image/png;base64,${AVATAR_PNG_BASE64}`;
const WEBP_DATA_URL = `data:image/webp;base64,${WEBP_1X1_BASE64}`;
const JPEG_DATA_URL = `data:image/jpeg;base64,${JPEG_1X1_BASE64}`;

const PNG_BYTES = Buffer.from(PNG_1X1_BASE64, 'base64');
const AVATAR_PNG_BYTES = Buffer.from(AVATAR_PNG_BASE64, 'base64');
const WEBP_BYTES = Buffer.from(WEBP_1X1_BASE64, 'base64');
const JPEG_BYTES = Buffer.from(JPEG_1X1_BASE64, 'base64');
const CROP = { x: 0.15, y: -0.2, zoom: 1.8 };

async function start() {
  const store = openStore({ dbPath: ':memory:' });
  const server = createApp({ store, indexPath });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return { baseUrl, store, server, close: () => new Promise(resolve => server.close(resolve)) };
}

async function rawApi(baseUrl, method, route, body, headers = {}) {
  const response = await fetch(baseUrl + '/api/v1' + route, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json', ...headers } : headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function rawBinary(baseUrl, route) {
  const response = await fetch(baseUrl + '/api/v1' + route);
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    cacheControl: response.headers.get('cache-control'),
    bytes: Buffer.from(await response.arrayBuffer()),
  };
}

async function createCharacter(baseUrl, name) {
  const created = await rawApi(baseUrl, 'POST', '/characters', { profile: { name } });
  assert.equal(created.status, 201);
  return created.body.character.id;
}

async function uploadImage(baseUrl, characterId, dataUrl, label) {
  return rawApi(baseUrl, 'POST', `/characters/${characterId}/images`, { dataUrl, label, width: 1, height: 1 });
}

function assertImmutableCache(cacheControl) {
  assert.equal(typeof cacheControl, 'string');
  assert.match(cacheControl, /public/);
  assert.match(cacheControl, /max-age=31536000/);
  assert.match(cacheControl, /immutable/);
}

test('a) 上传外貌图片返回 201 与元数据快照，原图可精确读取并拒绝非法输入', async t => {
  const s = await start(); t.after(() => s.close());
  const id = await createCharacter(s.baseUrl, '外貌图片测试');

  const uploaded = await uploadImage(s.baseUrl, id, PNG_DATA_URL, '  正面立绘  ');
  assert.equal(uploaded.status, 201);
  const { image, character, revision, updatedAt } = uploaded.body;
  assert.ok(image && character);
  assert.match(image.id, /^img_/);
  assert.equal(image.label, '正面立绘');
  assert.equal(image.mime, 'image/png');
  assert.equal(image.width, 1);
  assert.equal(image.height, 1);
  assert.equal(image.sizeBytes, PNG_BYTES.length);
  assert.ok(Number.isInteger(image.createdAt) && image.createdAt > 0);
  assert.equal(Object.hasOwn(image, 'data_base64'), false);
  assert.equal(Object.hasOwn(image, 'dataUrl'), false);
  assert.equal(revision, 2);
  assert.ok(Number.isInteger(updatedAt) && updatedAt > 0);
  assert.deepEqual(character.profile.appearanceImages, [image]);
  assert.equal(JSON.stringify(character.profile.appearanceImages).includes('data_base64'), false);
  assert.equal(JSON.stringify(character).includes('data_base64'), false);

  const downloaded = await rawBinary(s.baseUrl, `/characters/${id}/images/${image.id}`);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.contentType, 'image/png');
  assertImmutableCache(downloaded.cacheControl);
  assert.deepEqual(downloaded.bytes, PNG_BYTES);

  for (const dataUrl of ['data:image/svg+xml;base64,PHN2Zy8+', 'not-a-data-url']) {
    const rejected = await uploadImage(s.baseUrl, id, dataUrl, '非法图片');
    assert.equal(rejected.status, 400);
    assert.equal(rejected.body.error.code, 'bad_request');
  }
  const intact = await rawApi(s.baseUrl, 'GET', `/characters/${id}`);
  assert.equal(intact.body.revision, revision);
  assert.deepEqual(intact.body.character.profile.appearanceImages, [image]);

  const missing = await rawApi(s.baseUrl, 'GET', `/characters/${id}/images/img_missing`);
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'not_found');
});

test('a) 外貌图片支持 1×1 PNG / WebP / JPEG 样本并按各自 MIME 返回精确字节', async t => {
  const s = await start(); t.after(() => s.close());
  const id = await createCharacter(s.baseUrl, '多格式图片测试');
  const cases = [
    ['PNG 样本', PNG_DATA_URL, 'image/png', PNG_BYTES],
    ['WebP 样本', WEBP_DATA_URL, 'image/webp', WEBP_BYTES],
    ['JPEG 样本', JPEG_DATA_URL, 'image/jpeg', JPEG_BYTES],
  ];

  for (const [label, dataUrl, mime, bytes] of cases) {
    const uploaded = await uploadImage(s.baseUrl, id, dataUrl, label);
    assert.equal(uploaded.status, 201, `${label} 应上传成功`);
    assert.equal(uploaded.body.image.mime, mime);
    assert.equal(uploaded.body.image.label, label);
    assert.equal(uploaded.body.image.width, 1);
    assert.equal(uploaded.body.image.height, 1);
    assert.equal(uploaded.body.image.sizeBytes, bytes.length);
    assert.equal(Object.hasOwn(uploaded.body.image, 'data_base64'), false);
    assert.ok(uploaded.body.character.profile.appearanceImages.some(item => item.id === uploaded.body.image.id));

    const downloaded = await rawBinary(s.baseUrl, `/characters/${id}/images/${uploaded.body.image.id}`);
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.contentType, mime);
    assertImmutableCache(downloaded.cacheControl);
    assert.deepEqual(downloaded.bytes, bytes);
  }

  const persisted = await rawApi(s.baseUrl, 'GET', `/characters/${id}`);
  assert.deepEqual(
    persisted.body.character.profile.appearanceImages.map(item => [item.label, item.mime]),
    cases.map(([label, , mime]) => [label, mime]),
  );
  assert.equal(JSON.stringify(persisted.body.character.profile.appearanceImages).includes('data_base64'), false);
});

test('b) 设置、更新裁剪头像并不可变缓存读取，摘要稀疏附带，清空后返回 404', async t => {
  const s = await start(); t.after(() => s.close());
  const id = await createCharacter(s.baseUrl, '裁剪头像测试');
  const plainId = await createCharacter(s.baseUrl, '无头像角色');

  const uploaded = await uploadImage(s.baseUrl, id, PNG_DATA_URL, '头像原图');
  assert.equal(uploaded.status, 201);
  const imageId = uploaded.body.image.id;

  const set = await rawApi(s.baseUrl, 'PUT', `/characters/${id}/avatar`, {
    imageId,
    avatarDataUrl: AVATAR_PNG_DATA_URL,
    avatarCrop: CROP,
  });
  assert.equal(set.status, 200);
  assert.equal(set.body.character.profile.avatarImageId, imageId);
  assert.deepEqual(set.body.character.profile.avatarCrop, CROP);
  const firstUpdatedAt = set.body.character.profile.avatarUpdatedAt;
  assert.ok(Number.isInteger(firstUpdatedAt) && firstUpdatedAt > 0);

  const updatedCrop = { x: 0.5, y: 0.25, zoom: 2.2 };
  const updated = await rawApi(s.baseUrl, 'PUT', `/characters/${id}/avatar`, {
    imageId,
    avatarDataUrl: AVATAR_PNG_DATA_URL,
    avatarCrop: updatedCrop,
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.character.profile.avatarImageId, imageId);
  assert.deepEqual(updated.body.character.profile.avatarCrop, updatedCrop);
  const avatarUpdatedAt = updated.body.character.profile.avatarUpdatedAt;
  assert.ok(Number.isInteger(avatarUpdatedAt) && avatarUpdatedAt >= firstUpdatedAt);

  const avatar = await rawBinary(s.baseUrl, `/characters/${id}/avatar?v=${avatarUpdatedAt}`);
  assert.equal(avatar.status, 200);
  assert.equal(avatar.contentType, 'image/png');
  assertImmutableCache(avatar.cacheControl);
  assert.deepEqual(avatar.bytes, AVATAR_PNG_BYTES);

  const persisted = await rawApi(s.baseUrl, 'GET', `/characters/${id}`);
  assert.equal(persisted.body.character.profile.avatarImageId, imageId);
  assert.deepEqual(persisted.body.character.profile.avatarCrop, updatedCrop);
  assert.equal(persisted.body.character.profile.avatarUpdatedAt, avatarUpdatedAt);

  const list = await rawApi(s.baseUrl, 'GET', '/characters');
  assert.equal(list.status, 200);
  const summary = list.body.characters.find(item => item.id === id);
  const plainSummary = list.body.characters.find(item => item.id === plainId);
  assert.ok(summary && plainSummary);
  assert.equal(summary.avatarImageId, imageId);
  assert.equal(summary.avatarUpdatedAt, avatarUpdatedAt);
  assert.equal(Object.hasOwn(plainSummary, 'avatarImageId'), false);
  assert.equal(Object.hasOwn(plainSummary, 'avatarUpdatedAt'), false);

  const cleared = await rawApi(s.baseUrl, 'PUT', `/characters/${id}/avatar`, { imageId: '' });
  assert.equal(cleared.status, 200);
  assert.equal(Object.hasOwn(cleared.body.character.profile, 'avatarImageId'), false);
  assert.equal(Object.hasOwn(cleared.body.character.profile, 'avatarCrop'), false);
  assert.equal(Object.hasOwn(cleared.body.character.profile, 'avatarUpdatedAt'), false);

  const missing = await rawApi(s.baseUrl, 'GET', `/characters/${id}/avatar?v=${avatarUpdatedAt}`);
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'not_found');

  const after = await rawApi(s.baseUrl, 'GET', `/characters/${id}`);
  assert.equal(Object.hasOwn(after.body.character.profile, 'avatarImageId'), false);
});

test('c) GET 图片清单完整导出各立绘 dataUrl 与头像 imageId / crop / dataUrl', async t => {
  const s = await start(); t.after(() => s.close());
  const id = await createCharacter(s.baseUrl, '图片清单导出测试');

  const png = await uploadImage(s.baseUrl, id, PNG_DATA_URL, '正面');
  const jpeg = await uploadImage(s.baseUrl, id, JPEG_DATA_URL, '背面');
  assert.equal(png.status, 201);
  assert.equal(jpeg.status, 201);
  const pngId = png.body.image.id;

  const set = await rawApi(s.baseUrl, 'PUT', `/characters/${id}/avatar`, {
    imageId: pngId,
    avatarDataUrl: AVATAR_PNG_DATA_URL,
    avatarCrop: CROP,
  });
  assert.equal(set.status, 200);

  const exported = await rawApi(s.baseUrl, 'GET', `/characters/${id}/images`);
  assert.equal(exported.status, 200);
  assert.deepEqual(Object.keys(exported.body).sort(), ['avatar', 'images']);
  assert.equal(exported.body.images.length, 2);
  const byId = new Map(exported.body.images.map(item => [item.id, item]));
  const pngItem = byId.get(pngId);
  const jpegItem = byId.get(jpeg.body.image.id);
  assert.ok(pngItem && jpegItem);
  assert.equal(pngItem.label, '正面');
  assert.equal(pngItem.mime, 'image/png');
  assert.equal(pngItem.dataUrl, PNG_DATA_URL);
  assert.equal(jpegItem.label, '背面');
  assert.equal(jpegItem.mime, 'image/jpeg');
  assert.equal(jpegItem.dataUrl, JPEG_DATA_URL);
  for (const [item, bytes] of [[pngItem, PNG_BYTES], [jpegItem, JPEG_BYTES]]) {
    assert.equal(item.width, 1);
    assert.equal(item.height, 1);
    assert.equal(item.sizeBytes, bytes.length);
    assert.ok(Number.isInteger(item.createdAt) && item.createdAt > 0);
    assert.equal(Object.hasOwn(item, 'data_base64'), false);
  }
  assert.deepEqual(exported.body.avatar, {
    imageId: pngId,
    crop: CROP,
    dataUrl: AVATAR_PNG_DATA_URL,
  });
});

test('d) 删除非头像图不影响头像；删除头像指向的原图会同步清空头像引用与数据', async t => {
  const s = await start(); t.after(() => s.close());
  const id = await createCharacter(s.baseUrl, '删除图片测试');

  const first = await uploadImage(s.baseUrl, id, PNG_DATA_URL, '头像原图');
  const second = await uploadImage(s.baseUrl, id, JPEG_DATA_URL, '待删除副图');
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  const firstId = first.body.image.id;
  const secondId = second.body.image.id;

  const set = await rawApi(s.baseUrl, 'PUT', `/characters/${id}/avatar`, {
    imageId: firstId,
    avatarDataUrl: AVATAR_PNG_DATA_URL,
    avatarCrop: CROP,
  });
  assert.equal(set.status, 200);
  const avatarUpdatedAt = set.body.character.profile.avatarUpdatedAt;

  const removedSecondary = await rawApi(s.baseUrl, 'DELETE', `/characters/${id}/images/${secondId}`);
  assert.equal(removedSecondary.status, 200);
  assert.equal(removedSecondary.body.deleted, true);
  assert.equal(removedSecondary.body.imageId, secondId);
  assert.equal(removedSecondary.body.character.profile.avatarImageId, firstId);
  assert.deepEqual(removedSecondary.body.character.profile.avatarCrop, CROP);
  assert.equal(removedSecondary.body.character.profile.avatarUpdatedAt, avatarUpdatedAt);
  assert.deepEqual(removedSecondary.body.character.profile.appearanceImages.map(item => item.id), [firstId]);

  const intactAvatar = await rawBinary(s.baseUrl, `/characters/${id}/avatar?v=${avatarUpdatedAt}`);
  assert.equal(intactAvatar.status, 200);
  assert.equal(intactAvatar.contentType, 'image/png');
  assertImmutableCache(intactAvatar.cacheControl);
  assert.deepEqual(intactAvatar.bytes, AVATAR_PNG_BYTES);
  const intactImage = await rawBinary(s.baseUrl, `/characters/${id}/images/${firstId}`);
  assert.equal(intactImage.status, 200);
  assert.deepEqual(intactImage.bytes, PNG_BYTES);
  assert.equal((await rawApi(s.baseUrl, 'GET', `/characters/${id}/images/${secondId}`)).status, 404);

  const removedAvatarSource = await rawApi(s.baseUrl, 'DELETE', `/characters/${id}/images/${firstId}`);
  assert.equal(removedAvatarSource.status, 200);
  assert.equal(removedAvatarSource.body.deleted, true);
  assert.equal(removedAvatarSource.body.imageId, firstId);
  const profile = removedAvatarSource.body.character.profile;
  assert.equal((profile.appearanceImages || []).length, 0);
  assert.equal(Object.hasOwn(profile, 'avatarImageId'), false);
  assert.equal(Object.hasOwn(profile, 'avatarCrop'), false);
  assert.equal(Object.hasOwn(profile, 'avatarUpdatedAt'), false);

  const missingAvatar = await rawApi(s.baseUrl, 'GET', `/characters/${id}/avatar?v=1`);
  assert.equal(missingAvatar.status, 404);
  assert.equal(missingAvatar.body.error.code, 'not_found');
  assert.equal((await rawApi(s.baseUrl, 'GET', `/characters/${id}/images/${firstId}`)).status, 404);
  const exported = await rawApi(s.baseUrl, 'GET', `/characters/${id}/images`);
  assert.equal(exported.status, 200);
  assert.deepEqual(exported.body.images, []);
  assert.equal(exported.body.avatar, null);
});

test('e) 复制角色生成独立图片与头像，删除原角色后副本仍可读且原图片行全部清理', async t => {
  const s = await start(); t.after(() => s.close());
  const originalId = await createCharacter(s.baseUrl, '待复制角色');

  const first = await uploadImage(s.baseUrl, originalId, PNG_DATA_URL, '立绘一');
  const second = await uploadImage(s.baseUrl, originalId, JPEG_DATA_URL, '立绘二');
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  const originalFirstId = first.body.image.id;

  const set = await rawApi(s.baseUrl, 'PUT', `/characters/${originalId}/avatar`, {
    imageId: originalFirstId,
    avatarDataUrl: AVATAR_PNG_DATA_URL,
    avatarCrop: CROP,
  });
  assert.equal(set.status, 200);

  const originalRecord = await rawApi(s.baseUrl, 'GET', `/characters/${originalId}`);
  const originalImages = originalRecord.body.character.profile.appearanceImages;
  assert.equal(originalImages.length, 2);
  const originalIds = new Set(originalImages.map(item => item.id));

  const duplicated = await rawApi(s.baseUrl, 'POST', `/characters/${originalId}/duplicate`, {});
  assert.equal(duplicated.status, 201, 'POST /characters/:id/duplicate 应返回 201');
  const copied = duplicated.body.character;
  assert.notEqual(copied.id, originalId);
  assert.equal(duplicated.body.revision, 1);
  assert.ok(Number.isInteger(duplicated.body.updatedAt) && duplicated.body.updatedAt > 0);

  const copiedImages = copied.profile.appearanceImages;
  assert.equal(copiedImages.length, 2);
  const copiedIds = copiedImages.map(item => item.id);
  assert.equal(new Set(copiedIds).size, 2);
  for (const newId of copiedIds) {
    assert.match(newId, /^img_/);
    assert.equal(originalIds.has(newId), false);
  }
  for (const original of originalImages) {
    const match = copiedImages.find(item => item.label === original.label);
    assert.ok(match, `副本应复制立绘：${original.label}`);
    assert.equal(match.mime, original.mime);
    assert.equal(match.width, original.width);
    assert.equal(match.height, original.height);
    assert.equal(match.sizeBytes, original.sizeBytes);
    assert.equal(Object.hasOwn(match, 'data_base64'), false);
  }

  const copiedFirst = copiedImages.find(item => item.label === '立绘一');
  assert.equal(copied.profile.avatarImageId, copiedFirst.id);
  assert.notEqual(copied.profile.avatarImageId, originalFirstId);
  assert.deepEqual(copied.profile.avatarCrop, CROP);
  assert.ok(Number.isInteger(copied.profile.avatarUpdatedAt) && copied.profile.avatarUpdatedAt > 0);

  const assertCopiedImagesReadable = async () => {
    for (const [label, bytes] of [['立绘一', PNG_BYTES], ['立绘二', JPEG_BYTES]]) {
      const meta = copiedImages.find(item => item.label === label);
      const downloaded = await rawBinary(s.baseUrl, `/characters/${copied.id}/images/${meta.id}`);
      assert.equal(downloaded.status, 200);
      assert.equal(downloaded.contentType, meta.mime);
      assert.deepEqual(downloaded.bytes, bytes);
    }
  };
  const fetchCopiedAvatar = async () => rawBinary(s.baseUrl, `/characters/${copied.id}/avatar?v=${copied.profile.avatarUpdatedAt}`);
  const assertCopiedAvatarReadable = async () => {
    const avatar = await fetchCopiedAvatar();
    assert.equal(avatar.status, 200);
    assert.equal(avatar.contentType, 'image/png');
    assertImmutableCache(avatar.cacheControl);
    assert.deepEqual(avatar.bytes, AVATAR_PNG_BYTES);
  };

  await assertCopiedImagesReadable();
  await assertCopiedAvatarReadable();

  const deleted = await rawApi(s.baseUrl, 'DELETE', `/characters/${originalId}`);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.deleted, true);

  assert.equal((await rawApi(s.baseUrl, 'GET', `/characters/${originalId}`)).status, 404);
  assert.equal((await rawApi(s.baseUrl, 'GET', `/characters/${originalId}/avatar?v=1`)).status, 404);
  for (const original of originalImages) {
    assert.equal((await rawApi(s.baseUrl, 'GET', `/characters/${originalId}/images/${original.id}`)).status, 404);
  }

  await assertCopiedImagesReadable();
  await assertCopiedAvatarReadable();
  const copiedExport = await rawApi(s.baseUrl, 'GET', `/characters/${copied.id}/images`);
  assert.equal(copiedExport.status, 200);
  assert.equal(copiedExport.body.images.length, 2);
  assert.equal(copiedExport.body.avatar.imageId, copied.profile.avatarImageId);
  assert.deepEqual(copiedExport.body.avatar.crop, CROP);
  assert.equal(copiedExport.body.avatar.dataUrl, AVATAR_PNG_DATA_URL);

  const originalRows = s.store.db.prepare('SELECT COUNT(*) AS count FROM character_images WHERE character_id = ?').get(originalId);
  assert.equal(Number(originalRows.count), 0, '删除原角色后其文件夹与头像图片行应清理干净');
  const copiedRows = s.store.db.prepare('SELECT COUNT(*) AS count FROM character_images WHERE character_id = ?').get(copied.id);
  assert.equal(Number(copiedRows.count), 3, '副本应保留 2 张立绘与 1 份头像图片');
});
