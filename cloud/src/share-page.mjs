// Server-rendered home, read-only character share page and error pages.
// All dynamic values are escaped before entering HTML. Inline CSS/JS is fully self-contained.

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

const esc = escapeHtml;

const PROFS = {
  wuzhe: '武者', keji: '科技战士', kejizhanshi: '科技战士',
  qiyue: '契约人', qiyueren: '契约人',
  mofa: '魔法师', mofashi: '魔法师',
  yineng: '异能者', miqi: '秘器师', miqishi: '秘器师',
  chuancheren: '传承人', chaojishiyongzhe: '超级使用者',
};

const ATTR_DEFS = [
  { key: 'strength', label: '力量' },
  { key: 'agility', label: '敏捷' },
  { key: 'constitution', label: '体质' },
  { key: 'intelligence', label: '智力' },
  { key: 'temperament', label: '气质' },
  { key: 'willpower', label: '意志' },
  { key: 'perception', label: '感知' },
];

function str(value) {
  return value === null || value === undefined ? '' : String(value);
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function finite(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function firstFinite(list) {
  for (const value of list) {
    const n = finite(value);
    if (n !== undefined) return n;
  }
  return undefined;
}

function fmtNumber(n) {
  const r = Math.round(n * 100) / 100;
  return String(Object.is(r, -0) ? 0 : r);
}

function fmt(value, fallback = '—') {
  const n = finite(value);
  if (n !== undefined) return fmtNumber(n);
  const s = str(value).trim();
  return s || fallback;
}

function displayValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function sumItemValues(items) {
  let sum = 0;
  let found = false;
  for (const item of asArray(items)) {
    if (item && typeof item === 'object') {
      const n = finite(item.value);
      if (n !== undefined) {
        sum += n;
        found = true;
      }
    }
  }
  return found ? sum : undefined;
}

function fieldPairs(raw) {
  const pairs = [];
  const add = (key, value) => {
    const text = displayValue(value);
    if (!text.trim()) return;
    pairs.push([str(key).trim() || '备注', text]);
  };
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (entry && typeof entry === 'object') {
        add(entry.key ?? entry.name ?? '', entry.value ?? entry.text ?? '');
      } else if (typeof entry === 'string' && entry.trim()) {
        add('备注', entry);
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) {
      add(key, value);
    }
  }
  return pairs;
}

function tagList(raw) {
  if (Array.isArray(raw)) return raw.map(item => str(item).trim()).filter(Boolean);
  if (typeof raw === 'string') return raw.split(/[、,，;；]+/).map(item => item.trim()).filter(Boolean);
  return [];
}

function safeImageDataUrl(value) {
  const s = str(value).trim();
  if (!s) return '';
  return /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(s) ? s : '';
}

function formatDate(value) {
  const s = str(value);
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return match ? match[1] : (s ? s.slice(0, 20) : '—');
}

function attributeViews(card, summary) {
  const summaryAttrs = asObject(summary.attributes);
  const summaryAttrsAlt = asObject(summary.attrs);
  const cardAttrs = asObject(card.attributes);
  const farewell = str(asObject(asObject(card.talentGrowth).farewell).attr)
    || str(asObject(asObject(summary.talentGrowth).farewell).attr)
    || str(summary.transcendentAttr);
  return ATTR_DEFS.map(({ key, label }) => {
    const derivedRaw = summaryAttrs[key] !== undefined ? summaryAttrs[key] : summaryAttrsAlt[key];
    let total;
    let talent;
    let extra;
    let penalty;
    let transcendent = false;
    if (derivedRaw && typeof derivedRaw === 'object') {
      total = firstFinite([derivedRaw.total, derivedRaw.value]);
      talent = finite(derivedRaw.talent);
      extra = finite(derivedRaw.extra);
      penalty = finite(derivedRaw.penalty);
      transcendent = derivedRaw.transcendent === true || str(derivedRaw.dice) === 'D100';
    } else {
      total = finite(derivedRaw);
    }
    const raw = cardAttrs[key];
    if (total === undefined && typeof raw === 'number') total = finite(raw);
    if (total === undefined && raw && typeof raw === 'object') {
      const t = sumItemValues(raw.talentItems);
      const e = sumItemValues(raw.extraItems);
      if (t !== undefined) talent = t;
      if (e !== undefined) extra = e;
      if (t !== undefined || e !== undefined) total = (t || 0) + (e || 0);
    }
    if (total === undefined) total = firstFinite([summary[key]]);
    if (farewell === key) transcendent = true;
    const breakdown = [];
    if (talent !== undefined) breakdown.push('天赋 ' + fmtNumber(talent));
    if (extra !== undefined) breakdown.push('增减 ' + fmtNumber(extra));
    if (penalty !== undefined && penalty !== 0) breakdown.push('代偿 -' + fmtNumber(Math.abs(penalty)));
    return { key, label, show: fmt(total, '—'), breakdown: breakdown.join(' · '), transcendent };
  });
}

function vitalView(summary, card, key, currentKey, label) {
  const raw = summary[key];
  const block = asObject(raw);
  const cap = key.charAt(0).toUpperCase() + key.slice(1);
  const max = firstFinite([
    block.max, block.total, typeof raw === 'number' ? raw : undefined, block.value,
    summary[key + 'Max'], summary['max' + cap],
  ]);
  const current = firstFinite([block.current, summary[key + 'Current'], card ? card[currentKey] : undefined]);
  if (max === undefined && current === undefined) return { label, text: '—', pct: null };
  const maxShow = max !== undefined ? max : current;
  const currentShow = current !== undefined ? current : maxShow;
  const pct = maxShow > 0 ? Math.max(0, Math.min(100, Math.round((currentShow / maxShow) * 1000) / 10)) : null;
  return { label, text: fmtNumber(currentShow) + ' / ' + fmtNumber(maxShow), pct };
}

function specialTotal(summary, card, key) {
  const candidates = [
    asObject(summary.specials)[key],
    asObject(asObject(summary.derived).specials)[key],
  ];
  for (const value of candidates) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (value && typeof value === 'object') {
      const n = firstFinite([value.total, value.value]);
      if (n !== undefined) return n;
    }
  }
  const direct = firstFinite([summary[key], asObject(summary.derived)[key]]);
  if (direct !== undefined) return direct;
  const raw = asObject(card.special)[key];
  let sum = 0;
  let found = false;
  for (const item of asArray(raw)) {
    const n = finite(item && item.value);
    if (n !== undefined) {
      sum += n;
      found = true;
    }
  }
  return found ? sum : undefined;
}

function coinBalance(card, summary) {
  const resources = asObject(summary.resources);
  const coin = resources.coin;
  if (coin && typeof coin === 'object') {
    const n = finite(coin.balance);
    if (n !== undefined) return n;
  } else {
    const n = finite(coin);
    if (n !== undefined) return n;
  }
  const coinResource = asArray(card.resources).find(item => item && item.id === 'coin');
  let sum = 0;
  let found = false;
  for (const entry of asArray(coinResource && coinResource.entries)) {
    const n = finite(entry && entry.amount);
    if (n !== undefined) {
      sum += n;
      found = true;
    }
  }
  return found ? sum : undefined;
}

function enhancementTexts(list) {
  return asArray(list)
    .filter(item => item && typeof item === 'object' && item.kind === 'grant')
    .map(item => {
      const target = str(item.target).trim();
      const effect = str(item.effect).trim();
      return target && effect && target !== effect ? target + '：' + effect : (effect || target);
    })
    .filter(Boolean);
}

function compactSkillFields(rawFields, tags) {
  const fields = fieldPairs(rawFields);
  return tags.length ? fields.filter(([key]) => key !== '特征') : fields;
}

function skillViews(card, summary) {
  const settings = asObject(card.skillSettings);
  const core = asObject(settings.magicCore);
  const coreName = str(core.name).trim();
  const coreEnhancements = enhancementTexts(core.enhancements);
  const markers = asArray(settings.magicMarkers).filter(marker => marker && typeof marker === 'object');
  const cardSkills = asArray(card.skills).filter(item => item && typeof item === 'object');
  const source = cardSkills.length ? cardSkills : asArray(summary.skills);
  const seenIds = new Set();
  const views = source.filter(item => item && typeof item === 'object').map((item, index) => {
    const itemId = str(item.id).trim();
    if (itemId) seenIds.add(itemId);
    const code = str(item.professionCode || item.profession);
    const tags = tagList(item.tags);
    const by = asObject(item.grantedBy);
    let owner = null;
    if (by.kind === 'base') {
      owner = { sourceLabel: '法术基盘底板', ownerActive: true, enhancements: [] };
    } else if (by.kind === 'core' && Object.keys(core).length) {
      owner = {
        sourceLabel: coreName ? '核心标志物 · ' + coreName : '核心标志物',
        ownerActive: true,
        enhancements: coreEnhancements,
      };
    } else if (by.kind === 'marker') {
      const markerId = str(by.markerId).trim();
      const marker = markerId ? markers.find(entry => str(entry.id) === markerId) : null;
      if (marker) {
        const markerName = str(marker.name).trim();
        owner = {
          sourceLabel: markerName ? '标志物 · ' + markerName : '标志物',
          ownerActive: marker.equipped !== false,
          enhancements: enhancementTexts(marker.enhancements),
        };
      }
    }
    return {
      name: str(item.name).trim() || '技能 ' + (index + 1),
      profession: PROFS[code] || code,
      tags,
      fields: compactSkillFields(item.fields, tags),
      effect: str(item.effect).trim(),
      notes: str(item.notes).trim(),
      equipped: owner ? (owner.ownerActive && item.equipped !== false) : item.equipped !== false,
      favorite: item.favorite === true,
      isGrant: Boolean(owner),
      ownerActive: owner ? owner.ownerActive : true,
      sourceLabel: owner ? owner.sourceLabel : '',
      enhancements: owner ? owner.enhancements : [],
    };
  });
  const addGrantedSpell = (grant, { sourceLabel, ownerActive, equipped, enhancements = [] }) => {
    if (!grant || typeof grant !== 'object') return;
    const grantId = str(grant.id).trim();
    if (grantId && seenIds.has(grantId)) return;
    if (grantId) seenIds.add(grantId);
    const fieldsRaw = asObject(grant.fields);
    const fieldTags = tagList(fieldsRaw['特征']);
    const tags = fieldTags.length ? fieldTags : tagList(grant.tags);
    views.push({
      name: str(grant.name).trim() || '未命名法术',
      profession: '魔法师',
      tags,
      fields: compactSkillFields(fieldsRaw, tags),
      effect: str(grant.effect).trim(),
      notes: str(grant.notes).trim(),
      equipped: Boolean(equipped),
      favorite: grant.favorite === true,
      isGrant: true,
      ownerActive: Boolean(ownerActive),
      sourceLabel,
      enhancements,
    });
  };
  for (const grant of asArray(settings.magicBaseSpells)) {
    if (!grant || typeof grant !== 'object') continue;
    addGrantedSpell(grant, {
      sourceLabel: '法术基盘底板',
      ownerActive: true,
      equipped: grant.equipped !== false,
    });
  }
  for (const grant of asArray(core.addedSpells)) {
    if (!grant || typeof grant !== 'object') continue;
    addGrantedSpell(grant, {
      sourceLabel: coreName ? '核心标志物 · ' + coreName : '核心标志物',
      ownerActive: true,
      equipped: grant.equipped !== false,
      enhancements: coreEnhancements,
    });
  }
  for (const marker of markers) {
    if (!marker || typeof marker !== 'object') continue;
    const markerName = str(marker.name).trim();
    const ownerActive = marker.equipped !== false;
    const enhancements = enhancementTexts(marker.enhancements);
    for (const grant of asArray(marker.addedSpells)) {
      if (!grant || typeof grant !== 'object') continue;
      addGrantedSpell(grant, {
        sourceLabel: markerName ? '标志物 · ' + markerName : '标志物',
        ownerActive,
        equipped: ownerActive && grant.equipped !== false,
        enhancements,
      });
    }
  }
  return views;
}

function traitViews(card) {
  const result = [];
  const addTrait = (item) => {
    if (!item || typeof item !== 'object') return;
    const rawName = str(item.name).trim();
    const summary = str(item.summary).trim();
    const effect = str(item.effect).trim();
    const description = str(item.description).trim();
    const notes = str(item.notes).trim();
    const note = str(item.note).trim();
    const fields = fieldPairs(item.fields);
    const price = str(item.price).trim();
    const rawPriceStatus = str(item.priceStatus).trim();
    const priceStatus = rawPriceStatus === 'legacy_era' || rawPriceStatus === 'non_monetary' ? rawPriceStatus : '';
    const priceNote = str(item.priceNote).trim();
    const body = effect || description || summary || notes || note;
    if (!(rawName || body || fields.length || price || priceNote)) return;
    result.push({
      name: rawName || '特性',
      body,
      summary,
      effect,
      description,
      notes,
      note,
      fields,
      price,
      priceStatus,
      priceNote,
      preview: body,
    });
  };
  for (const item of asArray(card.customTraits)) addTrait(item);
  for (const item of asArray(card.traits)) addTrait(item);
  for (const [name, value] of Object.entries(asObject(card.featureNotes))) {
    if (String(name).startsWith('__')) continue;
    const body = displayValue(value).trim();
    if (name.trim() && body) {
      result.push({
        name: name.trim(), body, summary: '', effect: '', description: '', notes: '', note: '',
        fields: [], price: '', priceStatus: '', priceNote: '', preview: body,
      });
    }
  }
  const core = str(asObject(card.classCore).description).trim();
  if (core) {
    result.push({
      name: '职业核心', body: core, summary: '', effect: '', description: '', notes: '', note: '',
      fields: [], price: '', priceStatus: '', priceNote: '', preview: core,
    });
  }
  return result;
}

function inventoryViews(items) {
  return asArray(items).filter(item => {
    if (!item || typeof item !== 'object') return false;
    return Boolean(
      str(item.name).trim() || str(item.summary).trim() || str(item.description).trim()
      || str(item.effect).trim() || str(item.notes).trim() || str(item.price).trim()
      || str(item.priceNote).trim() || fieldPairs(item.fields).length
    );
  }).map(item => {
    const quantity = finite(item.quantity);
    const unit = str(item.unit).trim();
    const amount = quantity !== undefined && quantity !== 1
      ? fmtNumber(quantity) + (unit ? ' ' + unit : '')
      : unit;
    const meta = [amount, str(item.quality).trim(), str(item.type).trim()].filter(Boolean).join(' · ');
    const summary = str(item.summary).trim();
    const effect = str(item.effect).trim();
    const notes = str(item.notes).trim();
    const description = str(item.description).trim();
    const fields = fieldPairs(item.fields);
    const rawPriceStatus = str(item.priceStatus).trim();
    const priceStatus = rawPriceStatus === 'legacy_era' || rawPriceStatus === 'non_monetary' ? rawPriceStatus : '';
    const preview = summary || effect || notes || description
      || fields.map(([key, value]) => key + '：' + value).join(' ');
    return {
      name: str(item.name).trim() || '未命名物品',
      meta,
      summary,
      effect,
      notes,
      description,
      price: str(item.price).trim(),
      priceStatus,
      priceNote: str(item.priceNote).trim(),
      fields,
      preview,
    };
  });
}

function fieldListHtml(pairs) {
  return pairs.map(([key, value]) => `<div class="kv-row"><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join('');
}

function priceLabel(status) {
  if (status === 'legacy_era') return '旧时代标价';
  if (status === 'non_monetary') return '非卖品';
  return '标价';
}

function detailTextHtml(label, value) {
  return value ? `<p class="detail-text"><b>${esc(label)}</b><span>${esc(value)}</span></p>` : '';
}

function errorPage(title, message) {
  return String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · 时隙卡册</title>
<style>${BASE_CSS}</style>
</head>
<body>
<header class="topbar"><div class="topbar-inner"><a class="brand" href="/"><span class="brand-mark">隙</span><span>时隙卡册</span></a><span class="topbar-tag">云端驿站</span></div></header>
<main class="wrap error-page"><section class="error-card paper-panel"><p class="eyebrow">LOST IN THE TIME RIFT</p><h1>${esc(title)}</h1><p>${esc(message)}</p><a class="btn primary" href="/">返回首页</a></section></main>
</body>
</html>`;
}

export function renderHomePage({ stats = {} } = {}) {
  const count = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n.toLocaleString('en-US') : '0';
  };
  return String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="《时隙卡册》云端驿站：官方技能与物品库、玩家创意工坊、角色卡分享与跑团小队总览。">
<title>时隙卡册 · 云端驿站</title>
<style>${BASE_CSS}</style>
</head>
<body class="home-body">
<header class="topbar">
  <div class="topbar-inner">
    <a class="brand" href="/"><span class="brand-mark">隙</span><span>时隙卡册</span></a>
    <nav class="top-nav" aria-label="主导航"><a class="btn btn-ghost" href="/admin">管理后台</a></nav>
  </div>
</header>
<main class="wrap home">
  <section class="home-hero">
    <p class="eyebrow">SHIXI CODEX · CLOUD ARCHIVE</p>
    <h1 class="home-title">时隙卡册<span>云端驿站</span></h1>
    <p class="home-lead">官方技能与物品库、玩家创意工坊，以及跨设备可访问的角色卡分享页。<br>一处保管，处处可读。</p>
  </section>

  <section class="stat-grid" aria-label="云端数据">
    <article class="stat-card"><div class="stat-number">${esc(count(stats.skillCount))}</div><div class="stat-label">官方技能</div><div class="stat-en">SKILLS</div></article>
    <article class="stat-card"><div class="stat-number">${esc(count(stats.itemCount))}</div><div class="stat-label">官方物品</div><div class="stat-en">ITEMS</div></article>
    <article class="stat-card"><div class="stat-number">${esc(count(stats.workshopCount))}</div><div class="stat-label">工坊作品</div><div class="stat-en">WORKSHOP</div></article>
    <article class="stat-card"><div class="stat-number">${esc(count(stats.shareCount))}</div><div class="stat-label">云端角色卡</div><div class="stat-en">SHARED CARDS</div></article>
    <article class="stat-card"><div class="stat-number">${esc(count(stats.partyCount))}</div><div class="stat-label">小队数</div><div class="stat-en">PARTIES</div></article>
  </section>

  <section class="home-grid">
    <div class="code-panel paper-panel">
      <p class="section-kicker">SHARE &amp; PARTY</p>
      <h2>凭分享码或小队码打开</h2>
      <p>输入朋友给你的 6 位角色分享码，或队长提供的 6 位小队码。</p>
      <div class="code-mode" role="tablist" aria-label="查码类型">
        <button type="button" class="code-mode-btn is-active" data-code-mode="share" role="tab" aria-selected="true">查角色卡</button>
        <button type="button" class="code-mode-btn" data-code-mode="party" role="tab" aria-selected="false">查小队</button>
      </div>
      <form id="code-form" class="code-form" novalidate>
        <label class="sr-only" for="share-code-input">6 位分享码或小队码</label>
        <input class="code-input" id="share-code-input" name="code" maxlength="6" minlength="6" inputmode="latin" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC234" required>
        <button class="btn primary" id="code-submit" type="submit">打开角色卡</button>
      </form>
      <p class="form-hint" id="code-hint" role="status">角色卡与小队码均只含大写字母和数字，不含 0 / O / 1 / I / L。</p>
    </div>
    <div class="info-panel paper-panel">
      <p class="section-kicker">WHAT'S HERE</p>
      <h2>这里有什么</h2>
      <ul class="feature-list">
        <li><b>官方技能库</b><span>按职业整理，随时可取用。</span></li>
        <li><b>官方物品库</b><span>装备、消耗品与标价规则。</span></li>
        <li><b>玩家创意工坊</b><span>发布、下载与分享自制技能物品。</span></li>
        <li><b>云端角色卡</b><span>带立绘的只读分享页，手机电脑都能看。</span></li>
        <li><b>跑团小队</b><span>GM 视角小队仪表盘，集中查看全队角色。</span></li>
      </ul>
      <a class="btn" href="/admin">进入管理后台</a>
    </div>
  </section>
</main>
<footer class="footer"><span>时隙卡册 · 云端驿站</span><span>SHIXI CODEX</span></footer>
<script>
(function () {
  var form = document.getElementById('code-form');
  var input = document.getElementById('share-code-input');
  var hint = document.getElementById('code-hint');
  var submit = document.getElementById('code-submit');
  var modeButtons = document.querySelectorAll('[data-code-mode]');
  if (!form || !input || !hint) return;
  var mode = 'share';
  function normalHint() {
    return mode === 'party'
      ? '小队码只含大写字母和数字，不含 0 / O / 1 / I / L。'
      : '分享码只含大写字母和数字，不含 0 / O / 1 / I / L。';
  }
  function setMode(next) {
    mode = next === 'party' ? 'party' : 'share';
    Array.prototype.forEach.call(modeButtons, function (button) {
      var active = button.getAttribute('data-code-mode') === mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    if (submit) submit.textContent = mode === 'party' ? '打开小队' : '打开角色卡';
    hint.textContent = normalHint();
    hint.classList.remove('is-error');
  }
  function clean(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }
  Array.prototype.forEach.call(modeButtons, function (button) {
    button.addEventListener('click', function () {
      setMode(button.getAttribute('data-code-mode'));
      input.focus();
    });
  });
  input.addEventListener('input', function () {
    input.value = clean(input.value).slice(0, 6);
  });
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var code = clean(input.value);
    input.value = code;
    if (code.length !== 6) {
      hint.textContent = mode === 'party' ? '请输入 6 位小队码。' : '请输入 6 位分享码。';
      hint.classList.add('is-error');
      input.focus();
      return;
    }
    hint.textContent = normalHint();
    hint.classList.remove('is-error');
    window.location.href = (mode === 'party' ? '/p/' : '/s/') + encodeURIComponent(code);
  });
})();
</script>
</body>
</html>`;
}

export function renderShareNotFound() {
  return errorPage('没有找到这张角色卡', '分享码可能输入有误，或者作者已经撤回了这张角色卡。');
}

export function renderErrorPage(title = '页面暂时无法打开', message = '请稍后再试。') {
  return errorPage(title, message);
}

export function renderSharePage(share, { shareUrl = '' } = {}) {
  const card = asObject(share && share.card);
  const summary = asObject(share && share.summary);
  const profile = asObject(card.profile);
  const code = str(share && share.code).toUpperCase();
  const canonicalUrl = shareUrl || ('/s/' + encodeURIComponent(code));
  const name = str(share && share.name).trim() || str(profile.name).trim() || '未命名角色';
  const authorName = str(share && share.authorName).trim() || '匿名旅人';
  const profession = str(share && share.profession).trim() || str(profile.cls).trim() || str(card.class).trim() || str(summary.class).trim();
  const level = fmt(share && share.level !== undefined && share.level !== null ? share.level : (profile.level !== undefined && profile.level !== null ? profile.level : summary.level));
  const origin = str(profile.origin).trim() || str(card.origin).trim() || str(summary.origin).trim() || '—';
  const faction = str(card.faction).trim() || str(card.camp).trim() || str(profile.faction).trim() || str(profile.camp).trim() || str(profile.affiliation).trim() || str(summary.faction).trim() || '—';
  const updated = formatDate(share && share.updatedAt);
  const views = Number(share && share.views);
  const viewsText = Number.isFinite(views) && views >= 0 ? String(views) : '0';
  const avatar = safeImageDataUrl(share && share.avatarDataUrl);
  const monogram = Array.from(name.trim())[0] || '旅';

  const attrs = attributeViews(card, summary);
  const hp = vitalView(summary, card, 'hp', 'currentHp', '生命');
  const sp = vitalView(summary, card, 'sp', 'currentSp', '精神');
  const qi = vitalView(summary, card, 'qi', 'currentQi', '气');
  const armor = fmt(specialTotal(summary, card, 'armor'), '—');
  const dodgeRaw = firstFinite([
    summary.dodge, summary.evasion, specialTotal(summary, card, 'dodge'), specialTotal(summary, card, 'evasion'),
  ]);
  const dodge = fmt(dodgeRaw, '—');
  const core = [
    { label: hp.label, text: hp.text, pct: hp.pct },
    { label: sp.label, text: sp.text, pct: sp.pct },
    { label: qi.label, text: qi.text, pct: qi.pct },
    { label: '护甲', text: armor, pct: null },
    { label: '闪避', text: dodge, pct: null },
  ];
  const coin = fmt(coinBalance(card, summary), '0');
  const skills = skillViews(card, summary);
  const traits = traitViews(card);
  const backpack = inventoryViews(asObject(card.inventory).backpack);
  const warehouse = inventoryViews(asObject(card.inventory).warehouse);
  const gallery = asArray(share && share.gallery).map(safeImageDataUrl).filter(Boolean);

  const attrHtml = attrs.map(attr => `
          <div class="attr-card${attr.transcendent ? ' is-transcendent' : ''}">
            <div class="attr-top"><span class="attr-label">${esc(attr.label)}</span>${attr.transcendent ? '<span class="transcendent-tag">超凡 · D100</span>' : ''}</div>
            <div class="attr-total">${esc(attr.show)}</div>
            ${attr.breakdown ? `<div class="attr-break">${esc(attr.breakdown)}</div>` : ''}
          </div>`).join('');

  const coreHtml = core.map(item => `
          <div class="core-card">
            <div class="core-label">${esc(item.label)}</div>
            <div class="core-value">${esc(item.text)}</div>
            ${item.pct !== null ? `<div class="meter" aria-hidden="true"><span style="width:${esc(item.pct)}%"></span></div>` : ''}
          </div>`).join('');

  const skillsHtml = skills.length ? skills.map(skill => `
          <details class="skill">
            <summary>
              <span class="skill-name">${esc(skill.name)}</span>
              <span class="skill-flags">${skill.favorite ? '<span class="chip chip-gold">常用</span>' : ''}${!skill.equipped && skill.ownerActive ? '<span class="chip">未装备</span>' : ''}${!skill.ownerActive ? '<span class="chip">未装载</span>' : ''}${skill.sourceLabel ? `<span class="chip chip-gold">${esc(skill.sourceLabel)}</span>` : ''}${skill.profession ? `<span class="chip">${esc(skill.profession)}</span>` : ''}</span>
            </summary>
            <div class="skill-body">
              ${skill.tags.length ? `<div class="chip-row">${skill.tags.map(tag => `<span class="chip">${esc(tag)}</span>`).join('')}</div>` : ''}
              ${skill.fields.length ? `<dl class="kv">${fieldListHtml(skill.fields)}</dl>` : ''}
              ${skill.effect ? `<p class="skill-effect"><b>效果</b><span>${esc(skill.effect)}</span></p>` : ''}
              ${skill.notes ? `<p class="skill-notes"><b>备注</b><span>${esc(skill.notes)}</span></p>` : ''}
              ${skill.enhancements.length ? `<div class="skill-enhancements"><b>标志物强化效果</b><ul>${skill.enhancements.map(text => `<li>${esc(text)}</li>`).join('')}</ul></div>` : ''}
              ${!skill.tags.length && !skill.fields.length && !skill.effect && !skill.notes && !skill.enhancements.length ? '<p class="muted">暂无更多详细栏目。</p>' : ''}
            </div>
          </details>`).join('') : '<p class="empty-state">这张角色卡尚未记录技能。</p>';

  const traitsHtml = traits.length ? traits.map(trait => {
    const traitPriceLabel = priceLabel(trait.priceStatus);
    const hasTraitDetails = Boolean(trait.body || trait.fields.length || trait.price || trait.priceNote);
    return `
          <details class="trait-card">
            <summary>
              <span class="detail-card-head">
                <span class="detail-card-title">${esc(trait.name)}</span>
                ${trait.priceStatus ? `<span class="chip chip-gold">${esc(traitPriceLabel)}</span>` : ''}
                ${trait.preview ? `<span class="detail-card-preview">${esc(trait.preview)}</span>` : ''}
              </span>
            </summary>
            <div class="trait-card-body">
              ${detailTextHtml('简介', trait.summary)}
              ${detailTextHtml('效果', trait.effect)}
              ${detailTextHtml('描述', trait.description)}
              ${detailTextHtml('备注', trait.notes)}
              ${detailTextHtml('附注', trait.note)}
              ${!trait.summary && !trait.effect && !trait.description && !trait.notes && !trait.note && trait.body ? detailTextHtml('内容', trait.body) : ''}
              ${trait.fields.length ? `<dl class="kv kv-compact">${fieldListHtml(trait.fields)}</dl>` : ''}
              ${trait.price ? `<p class="item-price"><b>${esc(traitPriceLabel)}</b>：<span>${esc(trait.price)}</span></p>` : ''}
              ${trait.priceNote ? `<p class="item-price-note">${esc(trait.priceNote)}</p>` : ''}
              ${!hasTraitDetails ? '<p class="muted">暂无更多详细栏目。</p>' : ''}
            </div>
          </details>`;
  }).join('') : '<p class="empty-state">尚未记录特性。</p>';

  const inventoryHtml = (list) => list.length ? list.map(item => {
    const itemPriceLabel = priceLabel(item.priceStatus);
    const hasDetails = Boolean(item.summary || item.effect || item.notes || item.description || item.fields.length || item.price || item.priceNote);
    return `
            <details class="item-card">
              <summary>
                <span class="detail-card-head">
                  <span class="item-name detail-card-title">${esc(item.name)}</span>
                  ${item.meta ? `<span class="item-meta">${esc(item.meta)}</span>` : ''}
                  ${item.priceStatus ? `<span class="chip chip-gold">${esc(itemPriceLabel)}</span>` : ''}
                  ${item.preview ? `<span class="detail-card-preview">${esc(item.preview)}</span>` : ''}
                </span>
              </summary>
              <div class="item-card-body">
                ${detailTextHtml('简介', item.summary)}
                ${detailTextHtml('效果', item.effect)}
                ${detailTextHtml('备注', item.notes)}
                ${detailTextHtml('描述', item.description)}
                ${item.fields.length ? `<dl class="kv kv-compact">${fieldListHtml(item.fields)}</dl>` : ''}
                ${item.price ? `<p class="item-price"><b>${esc(itemPriceLabel)}</b>：<span>${esc(item.price)}</span></p>` : ''}
                ${item.priceNote ? `<p class="item-price-note">${esc(item.priceNote)}</p>` : ''}
                ${!hasDetails ? '<p class="muted">暂无更多详细栏目。</p>' : ''}
              </div>
            </details>`;
  }).join('') : '<p class="empty-state">行囊里空空的。</p>';

  const galleryHtml = gallery.length ? `
      <section class="section">
        <div class="section-head"><div><p class="section-kicker">GALLERY</p><h2 class="section-title">立绘与影像</h2></div><span class="section-note">点击图片查看大图</span></div>
        <div class="gallery">
          ${gallery.map((url, index) => `<button type="button" class="gallery-item" aria-label="查看立绘大图 ${index + 1}"><img data-lightbox src="${esc(url)}" alt="${esc(name)} · 立绘 ${index + 1}" loading="lazy" decoding="async"></button>`).join('')}
        </div>
      </section>
      <div class="lightbox" id="lightbox" hidden role="dialog" aria-modal="true" aria-label="立绘大图预览">
        <button type="button" class="lightbox-close" data-lightbox-close aria-label="关闭大图">×</button>
        <img id="lightbox-img" alt="">
      </div>` : '';

  return String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${esc(name)} 的《时隙卡册》只读角色卡。">
<title>${esc(name)} · 角色卡 · 时隙卡册</title>
<style>${BASE_CSS}</style>
</head>
<body class="share-body">
<header class="topbar">
  <div class="topbar-inner">
    <a class="brand" href="/"><span class="brand-mark">隙</span><span>时隙卡册</span></a>
    <div class="share-actions">
      <span class="code-pill"><span class="code-label">分享码</span><code id="share-code" data-code="${esc(code)}">${esc(code)}</code></span>
      <button type="button" class="btn btn-ghost" data-copy-target="share-code">复制分享码</button>
      <button type="button" class="btn primary" data-copy-target="share-url">复制链接</button>
      <span id="share-url" class="sr-only">${esc(canonicalUrl)}</span>
    </div>
  </div>
</header>

<main class="wrap page">
  <article class="sheet paper-panel">
    <header class="hero">
      <div class="avatar-wrap">
        ${avatar ? `<img class="avatar" src="${esc(avatar)}" alt="${esc(name)} 的头像">` : `<div class="avatar avatar-fallback" aria-label="角色头像占位">${esc(monogram)}</div>`}
      </div>
      <div class="hero-main">
        <p class="eyebrow">CHARACTER SHEET · 只读角色卡</p>
        <h1>${esc(name)}</h1>
        <p class="hero-sub">由 <b>${esc(authorName)}</b> 分享 · 更新于 ${esc(updated)}</p>
        <dl class="identity">
          <div class="identity-item"><dt>职业</dt><dd>${esc(profession || '—')}</dd></div>
          <div class="identity-item"><dt>等级</dt><dd>${esc(level)}</dd></div>
          <div class="identity-item"><dt>故乡</dt><dd>${esc(origin)}</dd></div>
          <div class="identity-item"><dt>阵营</dt><dd>${esc(faction)}</dd></div>
        </dl>
      </div>
    </header>

    <section class="section">
      <div class="section-head"><div><p class="section-kicker">ATTRIBUTES</p><h2 class="section-title">基础属性</h2></div><span class="section-note">超凡属性以 D100 结算</span></div>
      <div class="attr-grid">${attrHtml}
      </div>
    </section>

    <section class="section">
      <div class="section-head"><div><p class="section-kicker">VITALS</p><h2 class="section-title">核心状态</h2></div><span class="section-note">当前 / 上限</span></div>
      <div class="core-grid">${coreHtml}
      </div>
    </section>

    <section class="section">
      <div class="section-head"><div><p class="section-kicker">SKILLS</p><h2 class="section-title">技能</h2></div><span class="section-note">共 ${esc(skills.length)} 项 · 点击展开详情</span></div>
      <div class="skills">${skillsHtml}
      </div>
    </section>

    <section class="section">
      <div class="section-head"><div><p class="section-kicker">TRAITS</p><h2 class="section-title">特性</h2></div><span class="section-note">共 ${esc(traits.length)} 项 · 点击展开详情</span></div>
      <div class="traits">${traitsHtml}
      </div>
    </section>

    <section class="section">
      <div class="section-head"><div><p class="section-kicker">INVENTORY</p><h2 class="section-title">行囊与时空币</h2></div><span class="section-note">共 ${esc(backpack.length + warehouse.length)} 项 · 点击展开详情</span></div>
      <div class="inventory-layout">
        <div class="inventory-main">
          <div class="items">${inventoryHtml(backpack)}
          </div>
          ${warehouse.length ? `<details class="warehouse"><summary>仓库里的物品（${esc(warehouse.length)} 件）</summary><div class="items">${inventoryHtml(warehouse)}</div></details>` : ''}
        </div>
        <aside class="coin-card">
          <div class="coin-label">时空币</div>
          <div class="coin-value">${esc(coin)}</div>
          <div class="coin-sub">TIME-SPACE COIN</div>
        </aside>
      </div>
    </section>
${galleryHtml}
    <footer class="sheet-footer">
      <div><span class="brand-mark small">隙</span> 时隙卡册 · 云端只读角色卡</div>
      <div>被查看 ${esc(viewsText)} 次 · <a href="/">打开我的角色卡</a></div>
    </footer>
  </article>
</main>

<script>
(function () {
  function fallbackCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (error) { ok = false; }
    document.body.removeChild(area);
    return ok;
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () {
        if (!fallbackCopy(text)) throw new Error('copy failed');
      });
    }
    return new Promise(function (resolve, reject) {
      if (fallbackCopy(text)) resolve(); else reject(new Error('copy failed'));
    });
  }
  var copyButtons = document.querySelectorAll('[data-copy-target]');
  Array.prototype.forEach.call(copyButtons, function (button) {
    button.addEventListener('click', function () {
      var target = document.getElementById(button.getAttribute('data-copy-target'));
      if (!target) return;
      var text = String(target.href || target.textContent || '').trim();
      var original = button.textContent;
      copyText(text).then(function () {
        button.textContent = '已复制';
        window.setTimeout(function () { button.textContent = original; }, 1600);
      }).catch(function () {
        button.textContent = '复制失败';
        window.setTimeout(function () { button.textContent = original; }, 1600);
      });
    });
  });

  var box = document.getElementById('lightbox');
  var big = document.getElementById('lightbox-img');
  function closeLightbox() {
    if (!box) return;
    box.hidden = true;
    if (big) big.src = '';
    document.body.classList.remove('no-scroll');
  }
  var thumbs = document.querySelectorAll('[data-lightbox]');
  Array.prototype.forEach.call(thumbs, function (thumb) {
    thumb.addEventListener('click', function () {
      if (!box || !big) return;
      big.src = thumb.src;
      big.alt = thumb.alt || '立绘大图';
      box.hidden = false;
      document.body.classList.add('no-scroll');
    });
  });
  if (box) {
    box.addEventListener('click', function (event) {
      if (event.target === box || event.target.hasAttribute('data-lightbox-close')) closeLightbox();
    });
  }
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && box && !box.hidden) closeLightbox();
  });
})();
</script>
</body>
</html>`;
}

export function renderPartyPage(party, { partyUrl = '' } = {}) {
  const data = asObject(party);
  const code = str(data.code).toUpperCase();
  const name = str(data.name).trim() || '未命名小队';
  const gmName = str(data.gmName).trim();
  const creatorName = str(data.creatorName).trim() || '匿名旅人';
  const description = str(data.description).trim();
  const members = asArray(data.members);
  const canonicalUrl = partyUrl || ('/p/' + encodeURIComponent(code));
  const memberCount = members.length;
  const updated = formatDate(data.updatedAt);

  const cardsHtml = members.length ? members.map((member) => {
    const memberData = asObject(member);
    const share = asObject(memberData.share);
    const card = asObject(share.card);
    const summary = asObject(share.summary);
    const profile = asObject(card.profile);
    const cardCode = str(memberData.cardCode || share.code).toUpperCase();
    const memberName = str(share.name).trim() || str(profile.name).trim() || '未命名角色';
    const profession = str(share.profession).trim()
      || str(profile.cls).trim() || str(card.class).trim() || str(summary.class).trim() || '—';
    const levelRaw = share.level !== undefined && share.level !== null
      ? share.level
      : (profile.level !== undefined && profile.level !== null ? profile.level : summary.level);
    const level = fmt(levelRaw, '—');
    const levelNumber = finite(levelRaw);
    const roleNote = str(memberData.roleNote).trim();
    const avatar = safeImageDataUrl(share.avatarDataUrl);
    const monogram = Array.from(memberName.trim())[0] || '旅';
    const href = '/s/' + encodeURIComponent(cardCode);
    const attrs = attributeViews(card, summary);
    const hp = vitalView(summary, card, 'hp', 'currentHp', '生命');
    const sp = vitalView(summary, card, 'sp', 'currentSp', '精神');
    const qi = vitalView(summary, card, 'qi', 'currentQi', '气');
    const showQi = profession.includes('武者') && levelNumber !== undefined && levelNumber >= 3;
    const armor = fmt(specialTotal(summary, card, 'armor'), '—');
    const dodgeRaw = firstFinite([
      summary.dodge, summary.evasion, specialTotal(summary, card, 'dodge'), specialTotal(summary, card, 'evasion'),
    ]);
    const dodge = fmt(dodgeRaw, '—');
    const core = [
      hp,
      sp,
      ...(showQi ? [qi] : []),
      { label: '护甲', text: armor, pct: null },
      { label: '闪避', text: dodge, pct: null },
    ];
    const totalAttrs = attrs.length;
    const attrHtml = attrs.map(attr => `
            <div class="party-attr${attr.transcendent ? ' is-transcendent' : ''}">
              <div class="party-attr-top"><span class="party-attr-label">${esc(attr.label)}</span>${attr.transcendent ? '<span class="transcendent-tag">超凡 · D100</span>' : ''}</div>
              <strong class="party-attr-value">${esc(attr.show)}</strong>
            </div>`).join('');
    const vitalHtml = core.map(item => `
            <div class="party-vital">
              <div class="party-vital-label">${esc(item.label)}</div>
              <div class="party-vital-value">${esc(item.text)}</div>
              ${item.pct !== null ? `<div class="meter" aria-hidden="true"><span style="width:${esc(item.pct)}%"></span></div>` : ''}
            </div>`).join('');
    const skills = skillViews(card, summary).slice(0, 8);
    const skillsHtml = skills.length
      ? skills.map(skill => `<span class="party-skill-tag">${esc(skill.name)}</span>`).join('')
      : '<span class="party-muted">暂未记录技能</span>';
    return `
        <a class="party-card" href="${esc(href)}" aria-label="查看 ${esc(memberName)} 的完整角色卡">
          <div class="party-card-head">
            ${avatar ? `<img class="party-avatar" src="${esc(avatar)}" alt="${esc(memberName)} 的头像" loading="lazy" decoding="async">` : `<div class="party-avatar avatar-fallback" aria-hidden="true">${esc(monogram)}</div>`}
            <div>
              <h2 class="party-card-name">${esc(memberName)}</h2>
              <p class="party-card-prof">${esc(profession)} · Lv.${esc(level)}</p>
            </div>
          </div>
          ${roleNote ? `<p class="party-role"><b>小队定位</b>${esc(roleNote)}</p>` : '<p class="party-role party-muted"><b>小队定位</b>未填写</p>'}
          <div class="party-vitals">${vitalHtml}
          </div>
          <div class="party-attrs" aria-label="${esc(totalAttrs)} 项角色属性">${attrHtml}
          </div>
          <div class="party-skills"><span class="party-skills-label">关键技能</span>${skillsHtml}</div>
          <div class="party-card-cta"><span>查看完整角色卡</span><span aria-hidden="true">→</span></div>
        </a>`;
  }).join('') : '<p class="party-empty">这支小队还没有有效成员。队长可以打开角色卡，将小队码分享给队友，或使用客户端的「加入小队」功能。</p>';

  return String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${esc(name)} 的《时隙卡册》GM 视角小队总览。">
<title>${esc(name)} · 小队总览 · 时隙卡册</title>
<style>${BASE_CSS}</style>
</head>
<body class="share-body party-body">
<header class="topbar">
  <div class="topbar-inner">
    <a class="brand" href="/"><span class="brand-mark">隙</span><span>时隙卡册</span></a>
    <div class="share-actions">
      <span class="code-pill"><span class="code-label">小队码</span><code id="party-code" data-code="${esc(code)}">${esc(code)}</code></span>
      <button type="button" class="btn btn-ghost" data-copy-target="party-code">复制小队码</button>
      <button type="button" class="btn primary" data-copy-target="party-url">一键复制小队链接</button>
      <span id="party-url" class="sr-only">${esc(canonicalUrl)}</span>
    </div>
  </div>
</header>

<main class="wrap party-page">
  <article class="sheet paper-panel party-sheet">
    <header class="party-hero">
      <p class="eyebrow">PARTY OVERVIEW · GM 视角小队总览</p>
      <h1>${esc(name)}</h1>
      <p class="party-gm">GM 署名：<b>${esc(gmName || '—')}</b> · 创建者 ${esc(creatorName)} · 更新于 ${esc(updated)}</p>
      ${description ? `<p class="party-desc">${esc(description)}</p>` : '<p class="party-desc party-muted">队长还没有填写小队简介。</p>'}
      <div class="party-facts">
        <span class="code-pill"><span class="code-label">小队码</span><code>${esc(code)}</code></span>
        <span class="party-count">成员 ${esc(memberCount)} 人</span>
      </div>
    </header>

    <section class="section party-section">
      <div class="section-head">
        <div><p class="section-kicker">GM DASHBOARD</p><h2 class="section-title">小队成员一览</h2></div>
        <span class="section-note">点击任意成员卡片查看完整角色卡</span>
      </div>
      <div class="party-grid">${cardsHtml}
      </div>
    </section>

    <footer class="sheet-footer">
      <div><span class="brand-mark small">隙</span> 时隙卡册 · GM 视角小队总览</div>
      <div><a href="/">打开首页</a> · 转交小队链接给玩家可查看同页</div>
    </footer>
  </article>
</main>

<script>
(function () {
  function fallbackCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (error) { ok = false; }
    document.body.removeChild(area);
    return ok;
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () {
        if (!fallbackCopy(text)) throw new Error('copy failed');
      });
    }
    return new Promise(function (resolve, reject) {
      if (fallbackCopy(text)) resolve(); else reject(new Error('copy failed'));
    });
  }
  var copyButtons = document.querySelectorAll('[data-copy-target]');
  Array.prototype.forEach.call(copyButtons, function (button) {
    button.addEventListener('click', function () {
      var target = document.getElementById(button.getAttribute('data-copy-target'));
      if (!target) return;
      var text = String(target.href || target.textContent || '').trim();
      var original = button.textContent;
      copyText(text).then(function () {
        button.textContent = '已复制';
        window.setTimeout(function () { button.textContent = original; }, 1600);
      }).catch(function () {
        button.textContent = '复制失败';
        window.setTimeout(function () { button.textContent = original; }, 1600);
      });
    });
  });
})();
</script>
</body>
</html>`;
}

const BASE_CSS = String.raw`
:root {
  --paper: #f1e7d3;
  --paper-light: #fbf6ea;
  --paper-deep: #e5d6bb;
  --ink: #20322f;
  --ink-soft: #40514b;
  --teal: #1c5550;
  --teal-deep: #123d3a;
  --teal-soft: #3d756b;
  --gold: #b38a45;
  --gold-deep: #8b6629;
  --muted: #746e5e;
  --line: rgba(28, 85, 80, .18);
  --line-strong: rgba(28, 85, 80, .34);
  --shadow: 0 24px 70px rgba(64, 48, 24, .13);
  --serif: "Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, "Times New Roman", serif;
  --sans: "Noto Sans SC", "PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", system-ui, -apple-system, sans-serif;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-behavior: smooth; }
body {
  margin: 0;
  min-height: 100vh;
  color: var(--ink);
  font-family: var(--sans);
  line-height: 1.65;
  background-color: var(--paper);
  background-image:
    radial-gradient(circle at 10% 0%, rgba(255, 250, 235, .82), transparent 36rem),
    radial-gradient(circle at 92% 12%, rgba(61, 117, 107, .12), transparent 30rem),
    repeating-linear-gradient(0deg, rgba(90, 66, 35, .025) 0 1px, transparent 1px 4px);
  -webkit-font-smoothing: antialiased;
}
a { color: var(--teal); text-decoration-thickness: 1px; text-underline-offset: 3px; }
button, input { font: inherit; }
button { cursor: pointer; }
code { font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace; }
.sr-only {
  position: absolute !important; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
}
.no-scroll { overflow: hidden; }
.wrap { width: min(1120px, calc(100% - 32px)); margin: 0 auto; }
.topbar {
  position: sticky; top: 0; z-index: 40;
  background: rgba(247, 240, 226, .92);
  border-bottom: 1px solid var(--line);
  -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px);
}
.topbar-inner {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  width: min(1240px, calc(100% - 32px)); min-height: 64px; margin: 0 auto; padding: 10px 0;
}
.brand {
  display: inline-flex; align-items: center; gap: 10px; color: var(--teal-deep);
  text-decoration: none; font-family: var(--serif); font-weight: 800; font-size: 19px; letter-spacing: .08em;
  white-space: nowrap;
}
.brand-mark {
  display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px;
  border-radius: 10px 4px 10px 4px; color: #f8eed9; background: linear-gradient(135deg, var(--teal), var(--teal-deep));
  box-shadow: inset 0 0 0 1px rgba(255, 245, 218, .25), 0 5px 14px rgba(18, 61, 58, .25);
  font-family: var(--serif); font-size: 19px; letter-spacing: 0;
}
.brand-mark.small { width: 24px; height: 24px; font-size: 13px; border-radius: 7px 3px 7px 3px; vertical-align: middle; margin-right: 5px; }
.topbar-tag { color: var(--muted); font-size: 12px; letter-spacing: .16em; }
.top-nav { display: flex; align-items: center; gap: 8px; }
.share-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.code-pill {
  display: inline-flex; align-items: baseline; gap: 8px; padding: 6px 12px; border: 1px dashed var(--line-strong);
  border-radius: 999px; background: rgba(251, 246, 234, .75);
}
.code-label { color: var(--muted); font-size: 11px; letter-spacing: .12em; }
.code-pill code { color: var(--teal-deep); font-size: 16px; font-weight: 800; letter-spacing: .16em; }
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 38px; padding: 8px 16px; border: 1px solid var(--line-strong); border-radius: 10px;
  color: var(--teal-deep); background: rgba(251, 246, 234, .78); text-decoration: none;
  font-size: 14px; font-weight: 650; line-height: 1.2; transition: transform .15s ease, background .15s ease, box-shadow .15s ease;
}
.btn:hover { transform: translateY(-1px); background: var(--paper-light); box-shadow: 0 6px 18px rgba(40, 50, 40, .1); }
.btn:active { transform: translateY(0); }
.btn.primary { border-color: var(--teal); color: #fbf3e3; background: linear-gradient(135deg, var(--teal), var(--teal-deep)); box-shadow: 0 8px 20px rgba(18, 61, 58, .22); }
.btn.primary:hover { background: linear-gradient(135deg, #236660, var(--teal-deep)); }
.btn.btn-ghost { background: transparent; }
.paper-panel {
  background: linear-gradient(145deg, rgba(252, 248, 239, .96), rgba(246, 237, 221, .95));
  border: 1px solid rgba(95, 72, 38, .2); border-radius: 22px;
  box-shadow: var(--shadow), inset 0 1px 0 rgba(255, 252, 241, .8);
  position: relative;
}
.paper-panel::before {
  content: ""; pointer-events: none; position: absolute; inset: 10px; border: 1px solid rgba(120, 92, 48, .09); border-radius: 15px;
}
.eyebrow, .section-kicker {
  margin: 0 0 8px; color: var(--gold-deep); font-family: var(--sans); font-size: 11px; font-weight: 800;
  letter-spacing: .2em; text-transform: uppercase;
}
.page { padding: 28px 0 56px; }
.sheet { padding: 34px clamp(20px, 4vw, 52px) 26px; overflow: hidden; }
.hero { display: grid; grid-template-columns: 168px minmax(0, 1fr); gap: clamp(20px, 4vw, 40px); align-items: center; padding: 10px 0 30px; border-bottom: 1px solid var(--line); }
.avatar-wrap { position: relative; width: 168px; height: 168px; }
.avatar-wrap::before { content: ""; position: absolute; inset: -7px; border: 1px solid rgba(179, 138, 69, .45); border-radius: 46% 54% 50% 50% / 52% 46% 54% 48%; transform: rotate(-7deg); }
.avatar { position: relative; display: block; width: 168px; height: 168px; object-fit: cover; border-radius: 46% 54% 50% 50% / 52% 46% 54% 48%; border: 4px solid rgba(252, 247, 235, .9); box-shadow: 0 14px 32px rgba(37, 51, 43, .24); background: var(--paper-deep); }
.avatar-fallback { display: flex; align-items: center; justify-content: center; color: #f4e9d1; font-family: var(--serif); font-size: 64px; font-weight: 800; background: linear-gradient(145deg, #356d65, #163f3c); }
.hero-main { min-width: 0; }
.hero h1 { margin: 0 0 6px; color: var(--ink); font-family: var(--serif); font-size: clamp(30px, 5vw, 48px); line-height: 1.18; letter-spacing: .03em; overflow-wrap: anywhere; }
.hero-sub { margin: 0 0 20px; color: var(--muted); font-size: 13px; }
.identity { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 0; }
.identity-item { padding: 10px 13px; border: 1px solid var(--line); border-radius: 12px; background: rgba(255, 250, 240, .48); min-width: 0; }
.identity-item dt { margin-bottom: 2px; color: var(--muted); font-size: 11px; letter-spacing: .12em; }
.identity-item dd { margin: 0; color: var(--ink); font-family: var(--serif); font-size: 17px; font-weight: 700; overflow-wrap: anywhere; }
.section { padding: 28px 0 2px; }
.section-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.section-title { margin: 0; color: var(--teal-deep); font-family: var(--serif); font-size: 22px; letter-spacing: .04em; }
.section-note { color: var(--muted); font-size: 12px; text-align: right; }
.attr-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(132px, 1fr)); gap: 10px; }
.attr-card { position: relative; padding: 14px 14px 12px; border: 1px solid var(--line); border-radius: 14px; background: rgba(255, 251, 242, .62); overflow: hidden; }
.attr-card.is-transcendent { border-color: rgba(179, 138, 69, .7); background: linear-gradient(150deg, rgba(255, 248, 226, .95), rgba(240, 224, 189, .8)); box-shadow: inset 0 0 0 1px rgba(179, 138, 69, .12); }
.attr-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; min-height: 22px; }
.attr-label { color: var(--ink-soft); font-size: 13px; font-weight: 700; letter-spacing: .08em; }
.transcendent-tag { display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 999px; color: #fff8e8; background: linear-gradient(135deg, #b58a42, #7d5a22); font-size: 10px; font-weight: 700; letter-spacing: .04em; white-space: nowrap; }
.attr-total { margin-top: 2px; color: var(--teal-deep); font-family: var(--serif); font-size: 32px; font-weight: 800; line-height: 1.2; }
.attr-break { margin-top: 3px; color: var(--muted); font-size: 11px; }
.core-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; }
.core-card { padding: 14px 14px 13px; border: 1px solid var(--line); border-radius: 14px; background: linear-gradient(180deg, rgba(255, 251, 243, .65), rgba(237, 226, 207, .36)); min-width: 0; }
.core-label { color: var(--muted); font-size: 12px; letter-spacing: .08em; }
.core-value { margin-top: 2px; color: var(--ink); font-family: var(--serif); font-size: 22px; font-weight: 800; line-height: 1.3; overflow-wrap: anywhere; }
.meter { height: 5px; margin-top: 10px; border-radius: 999px; background: rgba(32, 50, 47, .1); overflow: hidden; }
.meter > span { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--teal-soft), var(--teal)); }
.skills { display: grid; gap: 8px; }
.skill { border: 1px solid var(--line); border-radius: 13px; background: rgba(255, 251, 243, .5); overflow: hidden; }
.skill > summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 15px; cursor: pointer; list-style: none; }
.skill > summary::-webkit-details-marker { display: none; }
.skill > summary::after { content: "＋"; flex: none; color: var(--gold-deep); font-size: 16px; font-weight: 700; }
.skill[open] > summary::after { content: "－"; }
.skill[open] > summary { background: rgba(28, 85, 80, .06); border-bottom: 1px solid var(--line); }
.skill-name { color: var(--teal-deep); font-family: var(--serif); font-size: 17px; font-weight: 700; overflow-wrap: anywhere; }
.skill-flags { display: inline-flex; flex-wrap: wrap; gap: 5px; justify-content: flex-end; margin-left: auto; }
.skill-body { padding: 12px 15px 15px; }
.chip-row { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 8px; }
.chip { display: inline-flex; padding: 1px 8px; border: 1px solid rgba(28, 85, 80, .22); border-radius: 999px; color: var(--teal); background: rgba(255, 252, 244, .55); font-size: 11px; line-height: 1.55; white-space: nowrap; }
.chip-gold { border-color: rgba(179, 138, 69, .4); color: var(--gold-deep); background: rgba(250, 235, 200, .45); }
.kv { margin: 8px 0 0; display: grid; gap: 5px; }
.kv-row { display: grid; grid-template-columns: minmax(72px, 116px) minmax(0, 1fr); gap: 10px; align-items: baseline; }
.kv dt { color: var(--muted); font-size: 12px; }
.kv dd { margin: 0; color: var(--ink-soft); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
.kv-compact .kv-row { grid-template-columns: minmax(64px, 100px) minmax(0, 1fr); }
.skill-effect, .skill-notes { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 8px; margin: 10px 0 0; color: var(--ink-soft); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
.skill-effect b, .skill-notes b { color: var(--gold-deep); font-size: 12px; font-weight: 700; }
.skill-enhancements { margin: 10px 0 0; padding: 9px 11px; border-left: 3px solid var(--gold); border-radius: 0 9px 9px 0; color: var(--ink-soft); background: rgba(250, 235, 200, .32); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
.skill-enhancements b { display: block; margin-bottom: 4px; color: var(--gold-deep); font-size: 12px; }
.skill-enhancements ul { margin: 0; padding-left: 18px; }
.skill-enhancements li { white-space: pre-wrap; overflow-wrap: anywhere; }
.traits { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; }
.trait-card, .item-card { border: 1px solid var(--line); border-radius: 13px; background: rgba(255, 251, 243, .52); overflow: hidden; }
.trait-card > summary, .item-card > summary { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 12px 15px; cursor: pointer; list-style: none; }
.trait-card > summary::-webkit-details-marker, .item-card > summary::-webkit-details-marker { display: none; }
.trait-card > summary::after, .item-card > summary::after { content: "＋"; flex: none; color: var(--gold-deep); font-size: 16px; font-weight: 700; line-height: 1.4; }
.trait-card[open] > summary::after, .item-card[open] > summary::after { content: "－"; }
.trait-card[open] > summary, .item-card[open] > summary { background: rgba(28, 85, 80, .06); border-bottom: 1px solid var(--line); }
.detail-card-head { display: flex; flex: 1; flex-wrap: wrap; align-items: baseline; gap: 4px 9px; min-width: 0; }
.detail-card-title { color: var(--teal-deep); font-family: var(--serif); font-size: 17px; font-weight: 700; overflow-wrap: anywhere; }
.item-card .detail-card-title { color: var(--ink); font-size: 16px; }
.detail-card-preview { display: -webkit-box; flex-basis: 100%; max-height: 3.3em; overflow: hidden; color: var(--ink-soft); font-size: 13px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.trait-card[open] .detail-card-preview, .item-card[open] .detail-card-preview { display: none; }
.trait-card-body, .item-card-body { display: grid; gap: 8px; padding: 12px 15px 15px; }
.detail-text { display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 8px; margin: 0; color: var(--ink-soft); font-size: 13px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
.detail-text b { color: var(--gold-deep); font-size: 12px; font-weight: 700; }
.detail-text span { white-space: pre-wrap; overflow-wrap: anywhere; }
.trait-card .kv, .item-card .kv { margin-top: 0; }
.inventory-layout { display: grid; grid-template-columns: minmax(0, 1fr) 170px; gap: 14px; align-items: start; }
.items { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.item-name { color: var(--ink); font-family: var(--serif); font-size: 16px; font-weight: 700; overflow-wrap: anywhere; }
.item-meta { color: var(--muted); font-size: 11px; }
.item-price { margin: 0; color: var(--gold-deep); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.item-price b { font-weight: 700; }
.item-price-note { margin: 0; color: var(--muted); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.warehouse { margin-top: 10px; border: 1px dashed var(--line-strong); border-radius: 12px; padding: 10px 12px; background: rgba(255, 250, 240, .35); }
.warehouse > summary { cursor: pointer; color: var(--teal); font-weight: 650; font-size: 13px; }
.warehouse .items { margin-top: 10px; }
.coin-card { position: sticky; top: 88px; padding: 18px 14px; border-radius: 16px; color: #f9efd9; background: linear-gradient(150deg, #1f5a55, #113a37); box-shadow: 0 16px 34px rgba(18, 61, 58, .24); text-align: center; overflow: hidden; }
.coin-card::after { content: ""; position: absolute; width: 110px; height: 110px; border: 1px solid rgba(249, 239, 217, .14); border-radius: 50%; right: -45px; bottom: -45px; box-shadow: 0 0 0 14px rgba(249, 239, 217, .04); }
.coin-label { font-family: var(--serif); font-size: 15px; letter-spacing: .14em; color: #f4dfb5; }
.coin-value { margin: 6px 0 2px; font-family: var(--serif); font-size: 34px; font-weight: 800; line-height: 1.15; overflow-wrap: anywhere; }
.coin-sub { color: rgba(249, 239, 217, .58); font-size: 9px; letter-spacing: .16em; }
.gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
.gallery-item { display: block; width: 100%; aspect-ratio: 3 / 4; padding: 0; border: 1px solid var(--line); border-radius: 13px; background: var(--paper-deep); overflow: hidden; box-shadow: 0 8px 20px rgba(60, 47, 27, .1); }
.gallery-item:hover { border-color: var(--gold); }
.gallery-item img { display: block; width: 100%; height: 100%; object-fit: cover; transition: transform .3s ease; }
.gallery-item:hover img { transform: scale(1.025); }
.lightbox { position: fixed; inset: 0; z-index: 100; display: flex; align-items: center; justify-content: center; padding: 30px; background: rgba(11, 22, 21, .9); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
.lightbox[hidden] { display: none; }
.lightbox img { max-width: min(100%, 1100px); max-height: 88vh; object-fit: contain; border-radius: 10px; box-shadow: 0 24px 80px rgba(0, 0, 0, .5); background: #13211f; }
.lightbox-close { position: absolute; top: 18px; right: 22px; width: 42px; height: 42px; border: 1px solid rgba(255, 248, 232, .45); border-radius: 50%; color: #fff7e8; background: rgba(0, 0, 0, .3); font-size: 28px; line-height: 1; }
.sheet-footer { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; margin-top: 30px; padding-top: 16px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
.empty-state { margin: 0; padding: 14px; border: 1px dashed var(--line-strong); border-radius: 12px; color: var(--muted); font-size: 13px; list-style: none; }
.muted { color: var(--muted); font-size: 13px; margin: 8px 0 0; }
.footer { display: flex; align-items: center; justify-content: space-between; width: min(1120px, calc(100% - 32px)); margin: 28px auto 0; padding: 16px 0 30px; color: var(--muted); font-size: 11px; letter-spacing: .12em; }
.home { padding: 44px 0 20px; }
.home-hero { max-width: 780px; margin-bottom: 32px; }
.home-title { margin: 0 0 14px; color: var(--teal-deep); font-family: var(--serif); font-size: clamp(42px, 8vw, 78px); font-weight: 800; line-height: 1.05; letter-spacing: .06em; }
.home-title span { display: block; margin-top: 8px; color: var(--ink-soft); font-family: var(--sans); font-size: clamp(15px, 2vw, 20px); font-weight: 500; letter-spacing: .3em; }
.home-lead { margin: 0; color: var(--ink-soft); font-size: clamp(14px, 1.7vw, 17px); line-height: 1.9; }
.stat-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin-bottom: 26px; }
.stat-card { position: relative; padding: 20px 18px 16px; border: 1px solid var(--line); border-radius: 17px; background: linear-gradient(150deg, rgba(252, 248, 239, .88), rgba(239, 228, 208, .58)); box-shadow: 0 10px 28px rgba(60, 48, 26, .06); overflow: hidden; }
.stat-card::after { content: ""; position: absolute; right: -18px; top: -18px; width: 68px; height: 68px; border: 1px solid rgba(28, 85, 80, .1); border-radius: 50%; box-shadow: 0 0 0 10px rgba(28, 85, 80, .035); }
.stat-number { color: var(--teal-deep); font-family: var(--serif); font-size: clamp(30px, 4vw, 42px); font-weight: 800; line-height: 1.1; }
.stat-label { margin-top: 6px; color: var(--ink-soft); font-size: 13px; font-weight: 650; }
.stat-en { margin-top: 2px; color: var(--muted); font-size: 9px; letter-spacing: .18em; }
.home-grid { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, .85fr); gap: 16px; }
.code-panel, .info-panel { padding: 28px; }
.code-panel h2, .info-panel h2 { margin: 0 0 8px; color: var(--teal-deep); font-family: var(--serif); font-size: 24px; }
.code-panel p, .info-panel p { color: var(--ink-soft); font-size: 14px; margin: 0 0 16px; }
.code-mode { display: inline-flex; gap: 4px; padding: 4px; margin-bottom: 12px; border: 1px solid var(--line); border-radius: 12px; background: rgba(255, 250, 240, .45); }
.code-mode-btn { padding: 7px 14px; border: 0; border-radius: 9px; color: var(--muted); background: transparent; font-size: 13px; font-weight: 650; }
.code-mode-btn:hover { color: var(--teal); }
.code-mode-btn.is-active { color: #fbf3e3; background: linear-gradient(135deg, var(--teal), var(--teal-deep)); box-shadow: 0 4px 10px rgba(18, 61, 58, .18); }
.code-form { display: flex; gap: 10px; align-items: stretch; }
.code-input { flex: 1; min-width: 0; padding: 12px 16px; border: 1px solid var(--line-strong); border-radius: 12px; color: var(--teal-deep); background: rgba(255, 252, 244, .8); font-family: "SFMono-Regular", Consolas, monospace; font-size: 21px; font-weight: 800; letter-spacing: .22em; text-transform: uppercase; outline: none; }
.code-input:focus { border-color: var(--teal); box-shadow: 0 0 0 3px rgba(28, 85, 80, .13); }
.code-input::placeholder { color: rgba(116, 110, 94, .45); font-weight: 500; letter-spacing: .16em; }
.form-hint { margin: 10px 0 0 !important; color: var(--muted) !important; font-size: 12px !important; }
.form-hint.is-error { color: #9b3d2c !important; }
.feature-list { list-style: none; margin: 0 0 20px; padding: 0; display: grid; gap: 11px; }
.feature-list li { display: grid; gap: 1px; padding-left: 14px; border-left: 2px solid rgba(179, 138, 69, .55); }
.feature-list b { color: var(--ink); font-size: 14px; }
.feature-list span { color: var(--muted); font-size: 12px; }
.error-page { display: flex; align-items: center; justify-content: center; min-height: 68vh; padding: 32px 0; }
.error-card { width: min(560px, 100%); padding: 42px 34px; text-align: center; }
.error-card h1 { margin: 0 0 10px; color: var(--teal-deep); font-family: var(--serif); font-size: 30px; }
.error-card p { margin: 0 0 22px; color: var(--ink-soft); }
.party-page { padding: 28px 0 56px; }
.party-sheet { padding: 30px clamp(18px, 3.2vw, 40px) 24px; overflow: hidden; }
.party-hero { padding: 4px 0 22px; border-bottom: 1px solid var(--line); }
.party-hero h1 { margin: 0 0 10px; color: var(--ink); font-family: var(--serif); font-size: clamp(30px, 4.6vw, 46px); line-height: 1.16; letter-spacing: .03em; overflow-wrap: anywhere; }
.party-gm { margin: 0 0 10px; color: var(--ink-soft); font-size: 14px; }
.party-gm b { color: var(--teal-deep); }
.party-desc { margin: 0 0 16px; max-width: 780px; color: var(--ink-soft); font-size: 14px; line-height: 1.85; white-space: pre-wrap; overflow-wrap: anywhere; }
.party-facts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.party-count { display: inline-flex; padding: 5px 11px; border: 1px solid var(--line); border-radius: 999px; color: var(--muted); background: rgba(255, 250, 240, .55); font-size: 12px; }
.party-section { padding-top: 24px; }
.party-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-top: 16px; }
.party-card { display: flex; flex-direction: column; gap: 11px; padding: 16px; border: 1px solid var(--line); border-radius: 16px; color: inherit; text-decoration: none; background: linear-gradient(150deg, rgba(255, 251, 243, .85), rgba(239, 227, 207, .55)); box-shadow: 0 10px 24px rgba(60, 48, 26, .06); transition: transform .16s ease, box-shadow .16s ease, border-color .16s ease; overflow-wrap: anywhere; }
.party-card:hover { transform: translateY(-2px); border-color: rgba(179, 138, 69, .55); box-shadow: 0 16px 32px rgba(60, 48, 26, .12); }
.party-card:focus-visible { outline: 3px solid rgba(28, 85, 80, .28); outline-offset: 2px; }
.party-card-head { display: grid; grid-template-columns: 66px minmax(0, 1fr); gap: 12px; align-items: center; }
.party-avatar { width: 66px; height: 66px; object-fit: cover; border-radius: 38% 62% 48% 52% / 52% 46% 54% 48%; border: 3px solid rgba(252, 247, 235, .92); box-shadow: 0 8px 18px rgba(37, 51, 43, .18); background: var(--paper-deep); }
.party-avatar.avatar-fallback { display: flex; align-items: center; justify-content: center; color: #f4e9d1; font-family: var(--serif); font-size: 28px; font-weight: 800; background: linear-gradient(145deg, #356d65, #163f3c); }
.party-card-name { margin: 0; color: var(--teal-deep); font-family: var(--serif); font-size: 20px; line-height: 1.25; overflow-wrap: anywhere; }
.party-card-prof { margin: 3px 0 0; color: var(--muted); font-size: 12px; }
.party-role { margin: 0; padding: 7px 10px; border-left: 3px solid var(--gold); border-radius: 0 8px 8px 0; color: var(--ink-soft); background: rgba(250, 235, 200, .35); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.party-role b { margin-right: 5px; color: var(--gold-deep); font-size: 11px; letter-spacing: .04em; }
.party-role.party-muted { color: var(--muted); font-style: italic; }
.party-muted { color: var(--muted); font-size: 12px; }
.party-vitals { display: grid; grid-template-columns: repeat(auto-fit, minmax(72px, 1fr)); gap: 7px; }
.party-vital { min-width: 0; padding: 8px 9px; border: 1px solid var(--line); border-radius: 10px; background: rgba(255, 251, 242, .62); }
.party-vital-label { color: var(--muted); font-size: 10px; letter-spacing: .06em; }
.party-vital-value { margin-top: 1px; color: var(--ink); font-family: var(--serif); font-size: 16px; font-weight: 800; line-height: 1.25; overflow-wrap: anywhere; }
.party-vital .meter { height: 4px; margin-top: 5px; }
.party-attrs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.party-attr { min-width: 0; padding: 7px 8px 6px; border: 1px solid var(--line); border-radius: 9px; background: rgba(255, 251, 242, .5); }
.party-attr.is-transcendent { border-color: rgba(179, 138, 69, .7); background: linear-gradient(150deg, rgba(255, 248, 226, .95), rgba(240, 224, 189, .8)); }
.party-attr-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 3px; }
.party-attr-label { color: var(--muted); font-size: 10px; letter-spacing: .04em; }
.party-attr-value { display: block; margin-top: 1px; color: var(--teal-deep); font-family: var(--serif); font-size: 19px; font-weight: 800; line-height: 1.2; overflow-wrap: anywhere; }
.party-attr .transcendent-tag { padding: 1px 5px; font-size: 8px; }
.party-skills { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.party-skills-label { flex: none; margin-right: 2px; color: var(--muted); font-size: 10px; letter-spacing: .08em; }
.party-skill-tag { display: inline-flex; padding: 2px 8px; border: 1px solid rgba(28, 85, 80, .22); border-radius: 999px; color: var(--teal); background: rgba(255, 252, 244, .55); font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
.party-card-cta { display: flex; align-items: center; justify-content: space-between; margin-top: auto; padding-top: 10px; border-top: 1px dashed var(--line); color: var(--teal); font-size: 12px; font-weight: 700; }
.party-empty { grid-column: 1 / -1; margin: 0; padding: 28px 18px; border: 1px dashed var(--line-strong); border-radius: 14px; color: var(--muted); background: rgba(255, 250, 240, .35); font-size: 13px; text-align: center; }
@media (max-width: 860px) {
  .core-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .identity { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .home-grid { grid-template-columns: 1fr; }
  .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .inventory-layout { grid-template-columns: 1fr; }
  .coin-card { position: static; display: flex; align-items: baseline; gap: 12px; text-align: left; padding: 16px 18px; }
  .coin-value { margin: 0; font-size: 28px; }
  .coin-sub { margin-left: auto; }
}
@media (max-width: 640px) {
  .wrap { width: calc(100% - 20px); }
  .topbar-inner { width: calc(100% - 20px); flex-wrap: wrap; gap: 6px; padding: 8px 0; }
  .topbar-tag { display: none; }
  .share-actions { justify-content: flex-start; width: 100%; gap: 6px; }
  .share-actions .btn { min-height: 34px; padding: 6px 11px; font-size: 12px; }
  .code-pill { padding: 4px 10px; }
  .page { padding: 14px 0 36px; }
  .sheet { padding: 22px 16px 18px; border-radius: 17px; }
  .hero { grid-template-columns: 104px minmax(0, 1fr); gap: 16px; padding-bottom: 22px; }
  .avatar-wrap, .avatar { width: 104px; height: 104px; }
  .avatar-fallback { font-size: 42px; }
  .hero h1 { font-size: 28px; }
  .hero-sub { margin-bottom: 12px; font-size: 12px; }
  .identity { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
  .identity-item { padding: 7px 9px; }
  .identity-item dd { font-size: 14px; }
  .section { padding-top: 22px; }
  .section-title { font-size: 19px; }
  .section-note { display: none; }
  .attr-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .attr-total { font-size: 27px; }
  .core-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .core-card:last-child { grid-column: span 2; }
  .core-value { font-size: 19px; }
  .skill > summary { padding: 11px 12px; flex-wrap: wrap; gap: 6px; }
  .skill-flags { flex-basis: 100%; justify-content: flex-start; margin-left: 0; order: 3; }
  .skill-body { padding: 11px 12px 13px; }
  .kv-row { grid-template-columns: 72px minmax(0, 1fr); gap: 8px; }
  .traits { grid-template-columns: 1fr; }
  .gallery { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .sheet-footer { font-size: 11px; }
  .home { padding-top: 30px; }
  .home-title { font-size: 44px; }
  .home-title span { font-size: 14px; }
  .code-panel, .info-panel { padding: 22px 18px; }
  .code-form { flex-direction: column; }
  .code-input { text-align: center; }
  .footer { flex-direction: column; align-items: flex-start; gap: 4px; }
  .lightbox { padding: 14px; }
  .lightbox-close { top: 10px; right: 12px; }
}
@media (max-width: 860px) {
  .party-grid { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .party-page { padding: 14px 0 36px; }
  .party-sheet { padding: 22px 16px 18px; border-radius: 17px; }
  .party-attrs { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .party-vitals { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .party-card { padding: 13px; }
  .party-card-name { font-size: 18px; }
  .code-mode { width: 100%; }
  .code-mode-btn { flex: 1; }
}
`;
