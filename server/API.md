# 时隙卡册后端 HTTP API（v1）

服务默认监听 `http://127.0.0.1:8787`。角色卡网页、官方技能库、官方物品库和后续的 QQ 骰娘插件都通过这份 API 共用同一份 SQLite 数据。

> **边界**：这里只提供角色卡数据的读取、写入与派生数值计算。  
> 不含骰点/检定规则，不连接 OneBot 11 / QQ，不负责 QQ 号与角色绑定或权限。  
> 机器人/插件侧如何写命令与如何接入 OneBot 11，见 [`adapters/onebot11/README.md`](adapters/onebot11/README.md)。

## 约定

- 所有业务接口前缀：`/api/v1`
- 请求与响应均为 UTF-8 JSON（`Content-Type: application/json`）。
- 写操作返回的 JSON 一般包含最新 `revision`（整数，从 1 单调递增）。
- 出错时统一返回：

```json
{
  "error": {
    "code": "revision_conflict",
    "message": "角色已被其他写入更新，请先读取最新修订再合并",
    "currentRevision": 4
  }
}
```

常见错误：`bad_request` 400、`not_found` 404、`method_not_allowed` 405、`unsupported_media_type` 415、`payload_too_large` 413、`revision_conflict` 409、`already_exists` 409、`skill_limit_exceeded` 409（专属灵术原创持有已满）、`insufficient_payment` 409（代偿／铸造魂力不足）、`forbidden` 403、`internal_error` 500。

- 默认只监听回环地址，适合同一台电脑上的浏览器与骰娘插件；没有账号/登录体系。  
  不要直接把未加保护的默认服务暴露到公网。官方目录（技能/物品）同步接口如果设置了 `SHIXI_ADMIN_TOKEN` 会校验 `X-Shixi-Admin-Token` 或 `Authorization: Bearer …`。
- `GET /api/v1/health` 可用于插件检测后端是否在线。

## 给插件用的快速流程

```text
网页新建/编辑角色  ──┐
                     ├─→ SQLite（后端唯一数据源） ─→ GET /characters/:id  /derived
骰娘插件（原子写入）──┘
```

1. `GET /api/v1/characters` 找到角色 id（QQ 号到角色 id 的对应关系由骰娘插件自己保存，不在本后端）。
2. `GET /api/v1/characters/:id` 取完整角色，或 `GET /api/v1/characters/:id/derived` 取现成合计。
3. 想从官方技能库给角色加技能时，**优先调用原子接口** `POST /api/v1/characters/:id/skills/official`；同一技能重复调用是幂等的，不会重复添加。
4. 想从官方物品库给角色背包/仓库加物品时，调用 `POST /api/v1/characters/:id/items/official`（传 `officialItemId` 与可选 `location: "backpack" | "warehouse"`）；同一物品已拥有时幂等返回。
5. 需要整卡修改时用 `PUT /api/v1/characters/:id` 并带 `baseRevision`；遇到 409 先重新 GET，再重放自己的改动。

Node.js 插件可直接用 [`sdk/shixi-client.mjs`](sdk/shixi-client.mjs)（零依赖），或用任意语言直接发 HTTP。

---

## 健康检查

### `GET /api/v1/health`

```json
{
  "status": "ok",
  "service": "shixi-codex-backend",
  "apiVersion": "v1",
  "time": "2026-12-25T13:42:00.000Z",
  "characters": 1,
  "officialSkills": 91,
  "officialContentSha256": "9d4cdf3ba782fe96137657bf98deb8902944dcfcd05f7f582d6380ff13f8925c",
  "officialSyncedAt": "2026-12-26T05:25:00.000Z",
  "officialItems": 27,
  "officialItemsContentSha256": "39793c7a3ec1863e369422e74a7a221889dc9d5ace4c9f8864963cdf61b66f14",
  "officialItemsSyncedAt": "2026-12-26T04:16:52.000Z"
}
```

---

## 角色

角色 JSON 的结构如下。完整字段、默认值与派生计算见 [`../src/app.js`](../src/app.js) 与 [`src/rules.mjs`](src/rules.mjs)；关键结构：

```json
{
  "id": "char_…",
  "profile": {
    "name": "星澜", "player": "", "gender": "", "race": "", "age": "",
    "origin": "童话", "cls": "魔法师", "subclass": "信仰学派", "level": 4,
    "role1": "先锋（一段专项晋升）", "role2": "辅助",
    "appearance": "", "background": ""
  },
  "talentGrowth": { "cls": "魔法师", "baseLevel": 1, "choices": [] },
  "currentHp": null,
  "currentSp": null,
  "currentIntelligence": null,
  "attributes": {
    "strength": { "talentItems": [{ "id": "…", "name": "初始力量", "value": 2, "fixed": true }], "extraItems": [] }
  },
  "extraHp": [{ "id": "…", "name": "龙心护符", "value": 3 }],
  "extraSp": [],
  "special": { "armor": [{ "id": "…", "name": "秘银软甲", "value": 6 }], "dr_physical": [], "db_all": [] },
  "customAttrs": [{ "name": "法则抗性", "items": [] }],
  "knowledge": [{ "id": "…", "name": "古代符文", "level": "3", "proficiency": 120 }],
  "skills": [{
    "id": "skill_…", "name": "火球术", "professionCode": "mofa",
    "fields": {
      "特征": "传承、元素、信仰", "施法时间": "1动作", "施法距离": "100米", "其他条件": "无",
      "释放难度": "22", "持续时间": "立即", "效果": "从你手中或法器顶部凝聚一道火光……", "相关法术&备注": ""
    },
    "notes": "我自己的施法习惯……", "favorite": false, "equipped": true, "officialSkillId": "mofa-c8a46ad472"
  }],
  "skillSettings": {
    "magicBase": "grimoire", "terminalSlots": null, "magicBonus": null,
    "magicBaseSpells": [],
    "magicCore": {
      "id": "marker_…", "name": "故事笔记本", "quality": "紫", "description": "……", "equipped": true,
      "addedSpells": [{ "id": "grant_…", "source": "custom", "name": "铁球落地", "fields": { "特征": "解构、民俗", "释放难度": "30", "效果": "……" }, "notes": "", "equipped": true, "favorite": false }],
      "enhancements": [
        { "id": "enh_…", "kind": "grant", "target": "", "effect": "向你的法术列表中添加【铁球落地】。" },
        { "id": "enh_…", "kind": "feature", "target": "身披角色", "effect": "施法速度加快，不再需要仪式……" }
      ],
      "notes": ""
    },
    "magicMarkers": [{
      "id": "marker_…", "name": "比萨斜塔的两枚铁球", "quality": "蓝", "description": "……", "equipped": true,
      "addedSpells": [{ "id": "grant_…", "source": "official", "officialSkillId": "mofa-…", "name": "铁球落地", "fields": { "特征": "解构、民俗", "释放难度": "30", "效果": "……" }, "notes": "", "equipped": true, "favorite": false }],
      "enhancements": [
        { "id": "enh_…", "kind": "feature", "target": "重力", "effect": "释放重力相关的魔法时难度 -5" },
        { "id": "enh_…", "kind": "casting", "target": "", "effect": "同时生成一个具有 10% 效果的小型相同法球……" }
      ],
      "notes": ""
    }]
  },
  "classCore": { "description": "" },
  "customTraits": [], "featureNotes": {},
  "inventory": { "backpack": [{ "id": "item_…", "name": "小还丹", "description": "…", "officialItemId": "consumables-0ab50a7e43" }], "warehouse": [] },
  "resources": [{ "id": "coin", "name": "时空币", "entries": [{ "id": "…", "label": "奖励", "amount": 120 }] }],
  "relations": { "allies": [{ "id": "…", "name": "艾琳", "relation": "同伴", "summary": "…" }], "grudges": [] },
  "createdAt": 1798206000000,
  "updatedAt": 1798206000000
}
```

七项基础属性键：`strength` 力量、`agility` 敏捷、`constitution` 体质、`intelligence` 智力、`temperament` 气质、`willpower` 意志、`perception` 感知。  
`special` 十五个键：`armor`、`resistance`、`hit`、`dr_all` / `dr_physical` / `dr_energy` / `dr_magic` / `dr_science` / `dr_mental`、`db_all` / `db_physical` / `db_energy` / `db_magic` / `db_science` / `db_mental`。  
`resources` 固定十项：`coin`、`inspiration`、`contacts`、`grudge`、`wonder`、`clue`、`renown`、`custom1`、`custom2`、`custom3`。
`inventory.backpack / warehouse` 的物品是角色自有的普通可编辑项。由官方目录加入的副本会额外带 `officialItemId` 来源标记（手写物品没有该字段），整卡 `PUT` 会保留它；价格与旧价提示已写入初始 `description`，之后可自由改动，不会回写官方目录。

#### 升级自动成长与属性增减项（均保存于角色）

- `attributes.<key>.talentItems`：天赋构成。手动项目 `{ id, name, value, fixed? }` 同时计入 `talent` 与属性总值。**升级时按职业规则自动增加的天赋值也以只读项存在这里**，额外带 `auto: true, autoClass, autoPart: "base" | "choice", autoAttr, autoCount, autoLevelFrom, autoLevelTo`（自选项另有 `autoLevels: [...]`）。同一属性多级成长聚合成一条自动项，例如超级使用者 Lv.2–Lv.4 的每级全属性 +2 汇总为 `value: 6, autoCount: 3`；自选项按所选属性聚合为 `autoPart: "choice"`。自动项 id 为 `auto_growth_base_<attr>` / `auto_growth_choice_<attr>`，重复规范化保持幂等。
- `attributes.<key>.extraItems`：**界面称「属性增减项」**，是直接作用于属性总值的正负调整（旧 API 字段名 `extraItems`、派生 `extra` 保留兼容，不代表只能增加、也不属于珍贵的天赋值）。`attributes.<key>.total = 天赋总值 + 属性增减合计 − 技能属性代偿`。跑团中的属性增减、装备/奇遇/加护等只改属性值，不写进 `talentItems`。
- `talentGrowth`：`{ cls, baseLevel, choices }` 为升级自动成长记账。`cls` 与当前 `profile.cls` 同步；`baseLevel` 是开始自动记账时的等级（新建角色为 `1`；旧角色/旧备份首次规范化时为当时的等级，**不追溯补发**）。当前等级 `L` 时自动成长覆盖 `baseLevel + 1 … max(baseLevel, L)` 每一级，因此 `Lv.1 → Lv.4` 共成长 3 次。`choices` 是自选职业已选的 `{ level, attr }` 列表；没有对应选择的升级就是待选。
- 每升一级的规则（`src/rules.mjs` 的 `TALENT_GROWTH_RULES`，按基准表各战职 talentGuide）：

| 当前职业 `profile.cls` | 每提升 1 个职业等级自动增加的天赋值 |
| --- | --- |
| 武者 | 七项基础属性各 +1；另在力量、敏捷、体质中自选一项额外 +1（选中项该级共 +2） |
| 异能者 | 七项各 +1；另在智力、意志、气质中自选一项额外 +1（选中项该级共 +2） |
| 魔法师 | 智力 +2；其余六项各 +1 |
| 科技战士 | 智力 +2；其余六项各 +1 |
| 契约人 | 气质 +2；其余六项各 +1 |
| 秘器师 | 意志 +2；其余六项各 +1 |
| 传承人 | 体质 +2；其余六项各 +1 |
| 超级使用者 | 七项基础属性各 +2；另可自选七项中的任意一项额外 +1（选中项该级共 +3） |

  **自选流程**：武者的三项、异能者的三项、超级使用者的七项是「基础自动部分立即计入 + 自选额外部分待选择」。多级跳升或暂未选择时，网页进入「属性成长」会在主面板上方显示待选提醒（剩余次数、下一次等级、可选项）；每点选一个属性，后端/网页用 `chooseTalentGrowth` 给最早一次待选等级写入 `choices` 并重建自选项。非自选职业没有待选。切换职业会按新职业重算当前等级范围内的自动成长并清空旧职业的 `choices`（之后重新待选）；下调等级会撤回对应等级的自动项和选择，重新升级会重新计入并再次待选。旧手填天赋项始终保留，不会作为自动项被清除。网页与 `normalizeCharacter` 在读取/整卡 `PUT` 时都会按 `talentGrowth` 幂等重建自动项，调用方无须手工维护自动项；直接通过 API 把角色 `profile.level` 调高并整卡 `PUT`，后端也会自动补齐成长与待选状态。插件读取 `attributes.<key>.talent` 或 `.total` 时已包含自动成长。
- `currentHp` / `currentSp`：当前可消耗的生命值 / 精神力。`null` 表示未消耗、当前值自动跟随上限；非负数为玩家记录的当前值。正常通过网页的 ±／输入修改；后端不会因技能代价改动它，也不会在读取时写入数据库（仅 `PUT` 保存时写回整卡）。**上限与当前值分开**：生命值 / 精神力实际是生命值上限 / 精神力上限属性，当前值只是可消耗的池。
- `currentIntelligence`：魔法师 2 级起通过「文明施法」使用的当前可消耗智力。`null` 表示未消耗、当前值等于智力上限；非负数为玩家按桌上检定失败差值登记的当前智力。与 `currentHp/currentSp` 相同，读取时自动夹到 `0…智力上限`，不会因上限变动抹掉已消耗数量的记录。该字段只影响智力自身的可消耗显示；**精神力上限及其它派生仍按智力上限计算**（规则原文精神公式中的「当前智力」在消耗智力时仍取智力上限，已由用户确认）。魔法师 1 级及以下、其他职业即使存了该字段，派生也按固定智力处理。短休／长休恢复由网页提供（短休恢复已消耗的一半，长休回满），后端只保存结果。

#### 属性来源算式（可选 `formula`）

所有来源项仍是原来的 `{ id, name, value }` 对象；只有填写了算式的来源项才多一个可选 `formula`。适用位置：`attributes.<key>.talentItems[]`（升级自动项只读，不允许算式）、`attributes.<key>.extraItems[]`、`extraHp[]`、`extraSp[]`、`special.<key>[]`、`customAttrs[].items[]`。旧数据没有该字段时照常按纯数字计算，不需要迁移。

```json
{
  "id": "attr_live_1", "name": "敏捷翻倍", "value": 20,
  "formula": {
    "text": "实时敏捷*2 + 感知",
    "refs": [
      { "name": "敏捷", "key": "attr.agility.total", "live": true },
      { "name": "感知", "key": "attr.perception.total", "live": false, "value": 10 }
    ]
  }
}
```

- `formula.text` 是用户确认的原文（含 `实时` 前缀）；`refs` 按文本中出现的顺序逐项记录，`name` 是文本里写的引用名，`key` 是稳定内部键。`live: true` 的引用每次按当前值重算；`live: false` 的引用带冻结值 `value: <数>`，之后依赖变化不影响它。`等级`（即使没写 `实时`）及所有 `实时…` 引用必须 `live: true`。
- `name`/`key` 的常用目标准确写法见下表。资源引用按**当前显示名**解析，所以自定义资源改名后，旧 `live` 引用可能失效；定值引用已存冻结值，不依赖名字。`value` 始终是当前来源项的两位小数贡献值：定值即保存的结果，实时式是最后一次有效结果缓存。服务端读取/整卡保存时由 `normalizeCharacter` 刷新缓存；`/derived` 总是即时重算，**以派生结果为准**，不要自行把原始 `formula` 文本交给 `eval`。

| 类别 | `key` / 引用写法 |
| --- | --- |
| 七项属性总值 | `attr.strength.total` / `力量`、`敏捷`、`体质`、`智力`、`气质`、`意志`、`感知`；其中 `智力` 是智力上限 `int.max` |
| 七项天赋小计 | `attr.<attrKey>.talent` / `力量天赋`…`智力天赋` |
| 当前值与上限 | `hp.current` 当前生命、`hp.max` 生命上限、`sp.current` 当前精神、`sp.max` 精神上限、`int.current` 当前智力、`int.max` 智力上限；兼收“当前生命值/精神力…”等全名 |
| 特殊属性合计 | `special.armor`、`special.resistance`、`special.hit`、`special.dr_<类型>`、`special.db_<类型>`；类型 `all/physical/energy/magic/science/mental` |
| 自定义属性 | `custom.0`…`custom.6`，文本固定写 `自定义1`…`自定义7` |
| 资源余额 | `resource.<十项 id>`，文本用资源当前显示名（例如 `时空币`、`人脉` 或自定义资源当前名） |
| 生效技能数 | `skills.active`，文本 `技能数量` |
| 等级 | `level`，文本 `等级` |

**生效技能数 `技能数量`**：仅数当前生效的普通技能（本职且 `equipped !== false`，专属灵术持有项例外地始终生效，契约书/魂技等无装配限制项始终生效，无职业格式的旧版自由技能保持生效）加上当前生效的额外法术（所属底板/核心始终生效或标志物 `equipped !== false`，且额外法术自身 `equipped !== false`）。未装配、非本职、未置顶、所属标志物未装载的不计；不改原有 `counts.skills`（全部普通技能数）。实现见 `../src/formula-tools.js` 的 `countActiveSkills`，与网页口径相同。

**运算规则**：仅支持 `+ - * /`、括号、数字、一元正负号、上述引用和紧挨引用前的 `实时`；`× ÷ \` 等同乘除，全角数字/符号可按同一语法识别。`实时` 只修饰紧随其后的一个引用，所以 `实时敏捷*2 + 感知 + 等级` 里敏捷与等级实时、感知定值。`等级` 永远实时。整条算式结果（两位小数）是该来源项的贡献值；它再按原有合计、代偿与上限公式参与计算。`deriveCharacter` 对实时引用建依赖图；当前值 `hp.current/sp.current/int.current` 受上限节点及夹取影响，所以上限的实时来源又引用当前值是循环。直接/间接循环不会无限递归：无法求值的行保留上次有效 `value`，并列入问题。

**诊断：`/derived` 新增 `formulas`、`referenceValues`、`resources`、`counts.activeSkills`**（既有属性、HP/SP、智力、特殊属性、自定义属性字段与数值仍保留）：

- `formulas.entries[]`：每个带算式的来源项一条，含 `path`（如 `attributes.strength.extraItems.0`）、`itemId`、`text`、`status: "live" | "fixed" | "stale" | "invalid"`、最终贡献 `value`、`refs[]`（已解析的实时当前值或冻结值）及 `issues[]`。`fixed` 含只含定值的算式；`stale` 是改名等事后导致实时引用失效，使用上次有效值；`invalid` 是语法/除零/数据结构错误或循环。
- `formulas.issues[]`：`{ path, code, message }`，`code` 可能为 `cycle`、`stale_reference`、`invalid_formula`、`division_by_zero`、`non_finite`；循环等错误行不套用未确认的新算式，也不静默把贡献按 0 处理（使用该项上次有效 `value`）。新输入在网页确认时已被拦截，不会写入；直接 API/导入的无效实时引用会安全保存并报告诊断。名称有歧义（例如两个资源同名）或 `formula.text` 与 `refs` 数量/文本/实时标记不一致也归无效。
- `referenceValues`：上述所有可引用键的当前值，供调试/插件使用：七项 `attr.<key>.total`、`attr.<key>.talent`、六个上下限、`special.*`、`custom.*`、`resource.*`、`skills.active`、`level`。

**一次性当前值输入**（网页行为，不新增角色字段）：生命值/精神力的当前值框允许输入完整算式；`当前` 表示本次操作前显示的当前值。以运算符开头时等价于在 `当前` 后继续写（`+10`、`-敏捷`、`*2`、`\2`）；纯数字仍是设置为该数。可以引用上表全部只读值和 `当前`，带括号与优先级；会先求值，再四舍五入两位、夹到 `0…上限`，达到上限仍记回 `currentHp/currentSp: null`。一次性输入不接受 `实时`，错误时不改值。默认 API 仍是直接写 `currentHp/currentSp` 的数值或 `null`。

`skills` 的 **结构化技能** 不再把名称、特征和效果塞进一整段文字：每条带 `professionCode`（六职业之一）与 `fields`，`fields` 的键就是该职业在官方《技能列表》里的原表栏目名（如魔法师为 特征/施法时间/施法距离/其他条件/释放难度/持续时间/效果/相关法术&备注，契约人为 代偿/约束/描述/ps）。`notes` 只保存玩家自己的「个人备注」，不混入原表的 `ps` 或相关法术栏。`equipped` 是装配状态（缺省／旧数据按 `true`）；异能者技能另有 `skillCategory: "general" | "exclusive"`（缺省 `general`）；契约书可选 `costChoice` 数值表示「最多 N 点精神力」或「最多 N 点生命值」这种可变代偿的实际投入。未知职业格式的旧版自由格式技能（`name + effect + tags + notes`）仍被兼容保留，网页中可继续编辑；新创建时须选择一个职业。各职业栏目请看下方「官方技能库」。

#### 技能原文解析、算式与属性加成

- **原文解析**（[`../src/skill-tools.js`](../src/skill-tools.js)，纯本地、不联网、不执行代码）：`detectProfession(raw)` 按标签猜职业（不确定时 `confident:false`）；`parseSkillText(raw, professionCode, professions?)` 按六职业原表栏目拆分为 `{ professionCode, name, fields, warnings, raw }`，兼容各职业别名与个人写法，不认识的「标签：内容」行留在正文并给提示；检测到第二条技能开头时只解析第一条并提示。`parseMageSpellText`（`src/magic-tools.js`）保留原名与返回结构，内部委托 `parseSkillText(raw, 'mofa')`。
- **技能效果状态（角色 JSON 扩展，全部可选）**：普通技能上可带 `bonusEnabled: false`（整项技能的属性加成总开关，缺省为开）、`effectOverrides: { "<栏目>|bonus或calc|<目标或片段>": { formula?, enabled?, snippet?, deleted? } }`（玩家对自动识别条目的改写，键由识别时的栏目、类别、目标与去空白片段生成；`formula` 改算式，`enabled` 单条开关，`snippet` 改写面板里显示的效果文本 ≤ 200 字且不改技能栏目原文，`deleted: true` 标记删除该自动识别条目：不再显示算式、不参与派生，面板保留「已删除」与「恢复自动识别」）与 `manualEffects: [{ id, kind: "bonus" | "calc", target?, formula, enabled, label? }]`。`target` 可为 `attr.<七项>`、`special.<armor|resistance|hit|dr_*|db_*>`、`hp.max`、`sp.max`、`custom.0…6`。`normalizeSkill`／网页 `normalizeCharacter` 共用 `normalizeEffectState` 做白名单、长度（算式 ≤ 500 字、效果文本 ≤ 200 字、覆盖 ≤ 50、手动 ≤ 20）与安全 id 规范化；空值与默认值不落库，从未用过的旧技能字节不变。
- **识别规则**：`scanSkillEffects`／`resolveSkillEffects` 只扫描技能原表栏目文字（不含个人备注）。提到的数值含七项属性与天赋、等级及「职业名+等级」、生命/精神与智力当前及上限、护甲/抗性/命中、六类减伤/增伤、`自定义1…7`、资源当前显示名、技能数量；未登记的数值（如「气上限」）不列出。常见句式自动换算为算式（如 `意志属性*5`、`意志+气质之和`、`气质值的十分之一`、`每10点智力可以增加10分钟` → `智力/10*10`）；算式全部为**实时引用**，由 `formula-tools.js` 的 `prepareLiveFormula`／`evaluateLiveFormula` 解析与试算。
- **属性加成**：只有「被动效果」栏、句子针对自身且无条件/时限/限定词且加数为常量或等价的加成默认生效；主动效果、带条件、限定某类灵术或指向他人/目标的只作为候选（`confidence:"candidate"`，带 `reasons`），默认不生效，玩家可逐条开启。生效范围：普通技能须本职且当前生效（武者/魔法师/科技战士/通用灵术需已装配；专属灵术、契约书、魂技本职即生效）；标志物给予的额外法术只显示、不自动加成。`collectSkillBonuses` 汇总进 `deriveCharacter(character, { skillBonuses })`：七项属性总值 ＝ 天赋 + 增减 − 代偿 + 技能加成；生命/精神上限与特殊属性来源同样加计技能加成；循环或无法求值的加成行按 0 计并出现在 `formulas.issues`（`path` 以 `skillBonuses.` 开头），不会阻断整卡保存。
- **`/derived` 新增 `skillBonuses`**：`{ attributes: { …七项合计 }, specials: { … }, customs: { "0"…"6": 合计 }, hp, sp, rows: [{ path, skillId, skillName, key, target, targetLabel, formula, snippet, fieldKey, origin }] }`；非零时 `attributes.<key>.skillBonus`、`special.<key>.skillBonus` 与 `hp/sp.skillBonus` 也会出现。`formulas.entries` 中技能加成条目 `path` 为 `skillBonuses.attr.<key>.<i>`、`skillBonuses.special.<key>.<i>`、`skillBonuses.hp.<i>`、`skillBonuses.sp.<i>`、`skillBonuses.custom.<n>.<i>`，`allLive: true` 表示其全部引用为实时。

#### 技能装配与代价（角色卡实际生效的规则）

角色新增可选对象 `skillSettings`，旧数据读取时自动补默认值（不改写原行，下次整卡保存才写回）：

| 字段 | 默认 | 取值与含义 |
| --- | --- | --- |
| `magicBase` | `"other"` | 法术基盘底板名称：`other` 其他／未定、`grimoire` 魔导书型、`sandbox` 沙盘型、`crystal` 水晶球型、`staff` 权杖型。名称只作记录与自动带出初始预设，不再锁死加值。 |
| `terminalSlots` | `null` | `null` 表示用科技战士默认个人战术终端（2级起 4 栏）；或 0–99 的整数，用于更高级／自定义终端的实际容量。1级及以下容量始终 0。 |
| `magicBonus` | `null` | **可自行填写的额外法术位加值**（0–99 的整数）。`null` 表示尚未手填：按底板带出规则书常见预设 `other +0 / grimoire +3 / sandbox +5 / crystal +3 / staff +3`；一旦手填为非负整数，就以手填值为准、不随 `magicBase` 切换改变。非法／越界值规范化回 `null`。 |
| `magicBaseSpells` | `[]` | 法术基盘**底板本身**附赠的额外法术（如魔导书型底板直接给予的法术），结构同下方「标志物额外法术」。始终生效，不占法术位。 |
| `magicCore` | `null` | 核心标志物（每个基盘至多一个）；对象结构同普通标志物，`equipped` 恒规范化为 `true`，始终生效且不占普通标志物栏位。 |
| `magicMarkers` | `[]` | 普通标志物数组。每项 `{ id, name, quality, description, equipped, addedSpells, enhancements, notes, officialItemId? }`。`description` 是简介背景（不是效果栏）；`enhancements` 是分条效果记录（字段名保留以兼容旧备份）。只有 `equipped !== false` 的项当前生效；记录即使卸下也保留。 |

**法术基盘标志物（`skill-mechanics.mjs` / `magic-kit.mjs`）**

- **普通标志物容量**：规则书「一个法术基盘最多装载 5 个标志物（核心另计）」；解构学派 9 级起「高等基盘构造学」允许最多 7 个。`equipCapacity` 仍只管普通技能栏位；普通标志物计数仅算 `magicMarkers` 中 `equipped !== false` 的项，网页在装配第 6 个（或解构 9 级后的第 8 个）时拦截并提示先卸下。核心标志物始终生效，不占这 5／7 个栏位。API 整卡 `PUT` 为方便导入允许超限保存，网页会警告并请玩家自行调整；不自动卸下玩家记录。
- **额外法术 `addedSpells[]`（以及 `magicBaseSpells[]`）**：每项 `{ id, source: "custom" | "official", name, fields, notes, equipped, favorite, officialSkillId? }`。统一使用魔法师八栏 `fields`（特征、施法时间、施法距离、其他条件、释放难度、持续时间、效果、相关法术&备注）；未知列剥离。`source:"official"` 必须带 `officialSkillId`，表示对官方技能库的链接；`fields`、`name` 是加入时的缓存副本，网页在官方目录已读取时优先按 `officialSkillId` 展示官方条目，目录读取失败／条目不存在时回退缓存并提示。`source:"custom"` 为原文解析或手填的自定义副本，可逐栏修改；解除链接即改回 `custom` 并去掉 `officialSkillId`（保留缓存栏目）。`equipped` **只表示这条额外法术自身的置顶／使用状态，默认 `true`**，并不占普通法术位；`favorite` 默认 `false`。**这些法术只嵌入底板／标志物数据，不会写进角色 `skills`，也不计入普通技能数／法术位限制**。网页把 `skills` 与所有这些额外法术投影为同一个可检索、可收藏、可编辑的技能列表：普通已装配魔法与当前可用的额外法术一起置顶；所属标志物未装载时其额外法术仍然可见、可搜索、可编辑，但标为不可用且不置顶；取消置顶的额外法术仍保留。`activeGrantedSpells`／网页 `activeGrantedSpellEntries` 只投影当前生效且未取消置顶的额外法术。把同一官方技能额外链接到标志物，不会重复占用普通法术位，也不会自动写入主技能表。
- **效果记录 `enhancements[]`（三类效果，字段名为兼容旧备份保留）**：每项 `{ id, kind: "grant" | "feature" | "casting" | "", target, effect }`。
  - `grant` = **给魔法的效果**：`effect` 抄录「向你的法术列表中添加【…】」等原文；不给 `target`（规范化保留空）。网页只显示在原文点名的、由其所属标志物给予的额外法术上（对效果原文里出现的法术名与同来源额外法术名做匹配；原文未点名任何已知法术时回退显示在同来源全部额外法术上），并明确说明卸下／移除标志物后该法术不可用。未装载时这些额外法术本身不可用，但 `grant` 原文说明仍显示，便于知道为何不能用。
  - `feature` = **加强特定特征的法术**：`target` 填写特征词和／或法术名称（多个用顿号分隔），`effect` 抄录原文。**指定法术只是名称检索的特例**：网页的适用检索同时对 `spell.fields.特征` 与 `spell.name` 匹配（兼容子串、忽略外层 `【】〖〗` 括号和名称末尾别名括号）。命中才在该法术旁提醒。旧备份的 `kind:"tag"` 与 `kind:"spell"` 读取时自动迁移为 `kind:"feature"`，`target` 原样保留；不再有独立的 `spell` 类型。
  - `casting` = **影响施法本身的效果**：`effect` 抄录对施法方式／动作／全局伤害骰等原文；不需要 `target`。已装载标志物的 `casting` 记录直接显示在**所有**可见法术详情旁，无需匹配，条件性内容由玩家自行判断。旧 `casting.target` 若存在仍原样保留但不再用于匹配。
  - 旧版未知的 `kind` 或新解析尚未由玩家选择类型的记录规范化为 `""`，**不猜类别、不参与提醒**；三类之外的值只有 `""` 一种兜底。玩家在网页逐条选择后才能成为 `grant`／`feature`／`casting`。**后端与网页都不会自动执行这些自然语言效果**：不自动改难度、伤害骰、动作、目标或资源，仅结构化记录／显示原文提醒。核心标志物始终生效；普通标志物 `equipped:false` 时其效果不进入生效提醒（其 `grant` 对不可用额外法术的说明除外）。是否生效由玩家按原文与桌上裁定。
- **导出／导入与迁移**：`currentIntelligence`、可手填加值、额外法术、标志物、三类效果都随整卡 JSON 与数据库保存（只扩展角色 JSON，无新表）；官方链接保存 id 与缓存栏目，离网仍可读。`normalizeCharacter` 对所有嵌套数组做白名单字段清理与安全 id 生成，旧角色缺少这些字段时自动补空默认值；旧效果 `tag/spell/casting` 与旧额外法术对象都无需手工改备份。`src/magic-tools.js` 的 `parseMarkerText` 在本地把标志物原文解析为 `{ markers: [{ name, quality, description, effects: [{ kind:"", target:"", text }], warnings }] }`（仅草稿，无网络）；确认后才写入角色。`parseMageSpellText` 同样只解析技能原文成八栏草稿。

**没有全局代偿／血契支付来源选项**：契约人的支付来源完全写在每个技能的 `fields["代偿"]` 文字里（见下文）。早期草稿曾保存过的 `skillSettings.contractPayment` 会被新规范化直接丢弃，不参与计算；不需要手工清理旧角色卡。

**装配上限**（网页「技能列表」上方职业适配面板及卸载／置顶按钮就是按这些公式实时运行；后端 API 提供相同的计算模块 `src/skill-mechanics.mjs`）：

| 当前角色职业（`profile.cls`） | 生效上限 | 说明 |
| --- | --- | --- |
| 武者 | 已装配武技数 ≤ `level` | 学习可以超过；超出只保留在技能表、标记未装配，仍可搜索／编辑。 |
| 魔法师 | 已装配魔法数 ≤ `level + (magicBonus ?? 底板预设 bonus)` | 基础=自身等级，加上可手填的法术位加值。加值为 `null` 时沿用底板常见预设，手填 0–99 后不再随底板变化；降低加值／切到更小预设若容纳不了现有装配，网页会拦截并提示先取消多余魔法。标志物额外法术不计入此数。 |
| 科技战士 | 已装配预存序列数 ≤ `terminalSlots ?? 4`（`level>=2`），否则 0 | 栏位容量只来自终端；不随等级额外增加。 |
| 异能者 · 通用灵术 | 已装配生效的通用灵术数 ≤ `floor(level/2)`（`level>=4`，否则 0） | 通用灵术可学习超过上限，多出的保留为未装配；官方库的 19 条异能者灵术全部按 `general` 加入。 |
| 异能者 · 专属灵术 | **持有的原创专属灵术数**（不是 `equipped` 数） ≤ `floor(level/2)`（`level>=3`，否则 0） | `skillCategory === "exclusive"`；`POST …/skills` 显式添加专属且已满时返回 409 `skill_limit_exceeded`；网页归类按钮同样拦截。每项复用灵术六栏，可写一组被动效果＋主动效果。 |
| 契约人／秘器师 | 没有按件数的装配上限 | 契约书数量不设上限，由可支付的代偿决定；秘器师由总铸造魂力预算决定。 |

- 只有 `professionCode` 与当前 `profile.cls` 相符的技能才计入该职业面板的装配数；其它职业技能仍在列表，标记 `非本职`、不装配生效。无 `professionCode` 的旧版自由格式保持原来的通用记录，不参与新机制计数。
- **加入时的自动装配**：用 `POST …/skills/official` 或 `POST …/skills` 添加有限栏位的技能，若省略 `equipped`，后端按加入前剩余栏位自动设 `true`（有空位）或 `false`（已满仍允许学会／保留）。显式传 `equipped` 则保留原值。已有技能可在网页点装配／取消，或整卡 `PUT` 改该布尔字段；旧数据缺 `equipped` 一律视为 `true`（因此下调等级/底板后可能超限，网页给出警告并让你自行取消）。网页的「已装配置顶」排序为：装配生效优先，其次收藏，再按原顺序。
- **代价的真实扣减点**是派生数值，而不是把支付金额硬改到某个属性数组里。代价从当前角色技能记录动态汇总（删除／改小字段会释放对应上限；重复官方加入幂等，不重复扣）。`POST …/skills/official` 与 `POST …/skills` 在加入前模拟派生，若新增后任一上限不足／属性被扣成负数，返回 409 `insufficient_payment`（带 `details.lacking`、`details.cost` 等），技能不插入、修订不增加。为允许编辑中修正或降级，整卡 `PUT` 不拒绝超限状态，但 `derived.hp/sp.costExceeded`／`skillCosts.unknown` 和网页警告会标出。

**代价解析口径**（`fields["代偿"]` 用于契约人，`fields["铸造魂力"]` 用于秘器师；`fields["消耗"]`／`消耗` 技能栏是使用时说明，不在派生中自动结算）：

- `契约人` 的 `代偿` 支持 `25精神力`、`25生命值`、`30精神力，2意志`、`最多1000点精神力，5点体质`、`最多1000点生命值，5点体质` 等写法。**支付来源由原文单位直接决定**：`N精神力`／`N魂力` 从精神力上限扣，`N生命`／`N生命值` 从生命值上限扣，其余七个属性名（力量/敏捷/体质/智力/气质/意志/感知）分别从对应属性总值扣 `N`。没有按等级自动判定或转换：要视作「血契」/非血契，直接把该技能的 `代偿` 字段中的 `精神力` 改成 `生命值`（或反向改回）即可，每个技能可不同；4级前是否允许这样手改由桌上人类裁定，后端/网页都不做等级锁。
- 可变写法 `最多 N 点精神力` / `最多 N 点生命值` 的实际扣减都取该技能的 `costChoice`（0–N 的数值，缺省 0，超出上限按上限处理），不会未经填写就按 N 硬扣；固定属性部分照扣。字段/选项改回后派生立即按新文字重算。
- `秘器师` 的 `铸造魂力` 支持纯数字（视为魂力，如 `50`）、`魂力：900`、`生命：100` 及上述属性名；`魂力：900` 换行 `生命：100`（原表「饮血」「噬魂」的写法）会同时扣精神上限 900 与生命上限 100。所有已掌握魂技的铸造消耗（含属性代偿）汇总，不允许铸造精神消耗总量超过自身精神力上限。
- 非数字、无法识别的片段不会被猜测扣减，而是进入 `derived.skillCosts.unknown`，网页职业适配面板给出逐条警告。数字按角色卡编辑，手续费／使用时消耗字段（冷却、每回合魂力等）不自动扣资源；实际使用请由旗子或骰娘插件结算。

**`/derived` 的代价与当前值输出**：每项 `attributes.<key>` 在存在属性代偿时多 `penalty`（代偿前只有 talent／extra）；`hp`／`sp` 多 `beforeCost`（扣直接代价前的可用上限，已反映属性代偿带来的属性变化）、`cost`（技能直接代价）、`costExceeded`、`max`（等于 `total`，提示这是上限）与 `current`（当前可消耗值）。`total = max = max(0, beforeCost − cost)` 是**扣除技能代价后的可用上限**；代价扣的是上限、不是只扣当前值。`current` 由角色 `currentHp/currentSp` 计算：`null` 时等于 `total`（满值且跟随上限）；有数值时夹到 `0…total`。因此降低上限（技能代价、等级下调）会把当前值显示压到新上限内，但不会把代价再减一次当前值；卸下／删除／改小技能释放上限后，仍保留玩家记录的已消耗量，恢复上限不会自动回满已记录的消耗。顶层多 `skillCosts` 汇总：

```json
{
  "hp": 25, "sp": 0, "attributePenalties": {},
  "groups": { "contract": { "sp": 0, "hp": 25 }, "forge": { "sp": 0, "hp": 0 } },
  "unknown": []
}
```

创建/更新时服务端会自动补全缺失字段、还原数组结构并忽略未知字段。

### 列表

- **`GET /api/v1/characters`** → 摘要：

```json
{ "characters": [{ "id": "char_…", "name": "星澜", "revision": 3, "createdAt": 1798206000000, "updatedAt": 1798206000000, "cls": "魔法师", "subclass": "信仰学派", "level": 4, "origin": "童话", "skillCount": 3 }] }
```

- **`GET /api/v1/characters?full=1`** → 所有角色完整对象：`{ "characters": [{ "character": {…}, "revision": 3, "updatedAt": … }] }`。网页启动时用这个接口一次加载。

### 新建 `POST /api/v1/characters`

可传 `{ "character": {…} }`，也可直接传角色对象；只给部分字段也可以。服务端生成/确认 `id`、`createdAt`、`updatedAt`，初始 `revision: 1`。

```json
// 请求（最小示例）
{ "profile": { "name": "星澜", "cls": "魔法师", "level": 4 } }
// 201
{ "character": { "id": "char_…", "profile": {…}, "skills": [], … }, "revision": 1, "updatedAt": 1798206000000 }
```

- `Location: /api/v1/characters/{id}`
- `id` 只能由字母、数字、`_`、`-` 组成；重复 id 返回 409 `already_exists`。

### 读取 `GET /api/v1/characters/:id`

```json
{ "character": {…}, "revision": 3, "updatedAt": 1798206000000 }
```

### 更新 `PUT /api/v1/characters/:id`

可传 `{ "character": {…}, "baseRevision": 3 }`，或直接传角色对象并用 `If-Match: "3"`。**建议带修订号**：它会与当前数据库修订比对，过期时返回 409 `revision_conflict` 并带 `currentRevision`，不会覆盖别人更新的内容。不带修订号则后写覆盖先写。

```json
// 200
{ "character": {…}, "revision": 4, "updatedAt": 1798207000000 }
```

服务器会保留原 `id`、`createdAt`，重设 `updatedAt`。

### 删除 `DELETE /api/v1/characters/:id`

```json
{ "deleted": true, "id": "char_…" }
```

### 复制 `POST /api/v1/characters/:id/clone`

请求可空或 `{ "name": "星澜的副本" }`；不带名字时自动加 ` · 副本`。返回新角色（新 id、revision 1、创建时间新）。原角色不受影响。

### 派生数值 `GET /api/v1/characters/:id/derived`

根据基准 1.3.0 规则计算好的**纯数值结果**。只算数值，不进行骰点或判定。

```json
{
  "characterId": "char_…",
  "revision": 4,
  "derived": {
    "attributes": {
      "strength": { "label": "力量", "talent": 2, "extra": 1, "total": 3 },
      "constitution": { "label": "体质", "talent": 4, "extra": 1, "total": 5 }
    },
    "hp": { "base": 25, "talentPer": 4, "talentContribution": 16, "extra": 3, "attrBonus": 0, "total": 44, "attrKey": null, "talentLabel": "体质天赋", "beforeCost": 44, "cost": 0, "costExceeded": false, "max": 44, "current": 44 },
    "sp": { "base": 0, "talentPer": 3, "talentContribution": 12, "extra": 0, "attrBonus": 3, "total": 15, "attrKey": "intelligence", "talentLabel": "智力天赋", "beforeCost": 15, "cost": 0, "costExceeded": false, "max": 15, "current": 15 },
    "intelligence": { "enabled": true, "max": 20, "current": 17, "spent": 3 },
    "specials": { "armor": { "label": "护甲", "total": 8 }, "dr_physical": { "label": "物理减伤", "total": 4 }, "db_all": { "label": "全能增伤", "total": 0 } },
    "customAttrs": [{ "index": 0, "name": "法则抗性", "total": 4 }],
    "class": "魔法师", "subclass": "信仰学派", "origin": "童话", "level": 4,
    "skillCosts": { "hp": 0, "sp": 0, "attributePenalties": {}, "groups": { "contract": { "sp": 0, "hp": 0 }, "forge": { "sp": 0, "hp": 0 } }, "unknown": [] }
  }
}
```

`attributes.<key>.talent` 已含天赋自动成长；`extra` 是属性增减项合计（正负均计入）；`total = talent + extra − penalty`（`penalty` 只在契约人的属性代偿非零时出现）。`hp/sp.total = hp/sp.max = max(0, beforeCost − cost)` 已扣除契约代偿与铸造魂力；`hp/sp.current` 才是当前可消耗值。没有选择职业时 `hp/sp.total`、`max`、`current` 都按 0 处理，与网页端计算一致。

`attributes.intelligence` 在原有 `label/talent/extra/total` 基础上多 `consumable`（是否 2 级及以上魔法师）、`max`、`current`；顶层 `intelligence: { enabled, max, current, spent }` 是魔法师的智力池。`enabled=false` 时 `current=max=total`、`spent=0`；`enabled=true` 时 `max` 为属性构成得到的智力上限（最低 0），`current` 由角色 `currentIntelligence` 计算（`null` 即满值，否则夹到 `0…max`），`spent = max − current`。**`sp.attrBonus` 等其它派生始终取智力上限 `attributes.intelligence.total/max`，不会因 `intelligence.current` 下降而减少**；因此消耗智力不会连带降低精神力上限，也不会自动消耗精神力。要显示魔法师智力请用 `${intelligence.current}/${intelligence.max}`；其它职业可继续读 `attributes.intelligence.total`。

技能、知识、资源、背包等的其它合计不在 `/derived` 中（插件可直接从角色对象求和）。旧插件继续读 `hp.total/sp.total` 作为扣代价后的上限仍然兼容；要显示可消耗数值请用 `${hp.current}/${hp.max}`。

### 追加手写技能 `POST /api/v1/characters/:id/skills`

创建结构化技能时先选择职业。`professionCode` 的六种取值对应六套独立栏目：

| professionCode | 职业 · 技能类型 | `fields` 的栏目（按此顺序） |
| --- | --- | --- |
| `wuzhe` | 武者 · 武技 | 特征、描述、需求、被动效果、主动效果、ps |
| `keji` | 科技战士 · 预存序列 | 等级、自身需求、设备需求、效果、ps |
| `qiyue` | 契约人 · 契约书 | 代偿、约束、描述、ps |
| `mofa` | 魔法师 · 魔法 | 特征、施法时间、施法距离、其他条件、释放难度、持续时间、效果、相关法术&备注 |
| `yineng` | 异能者 · 灵术 | 特征、学习条件、学派、被动效果、主动效果、ps |
| `miqi` | 秘器师 · 魂技 | 品质、特征、来源、铸造魂力、消耗、冷却、效果、ps |

```json
// 请求：给灵术填写它自己的栏目
{ "skill": {
  "name": "手写灵术", "professionCode": "yineng",
  "fields": { "特征": "通用、派生", "学习条件": "至少上过一次战职课程", "学派": "碎律灵术",
              "被动效果": "……", "主动效果": "……", "ps": "" },
  "notes": "我自己的用法备注", "favorite": false,
  "skillCategory": "general", "equipped": true
} }
// 201
{ "character": {…更新后的完整角色…}, "revision": 5, "updatedAt": 1798208000000,
  "skill": { "id": "skill_…", "name": "手写灵术", "professionCode": "yineng", "fields": {…六个栏目…}, "notes": "我自己的用法备注", "favorite": false, "equipped": true, "skillCategory": "general" } }
```

`id` 省略时服务端生成。结构化技能只保留该职业的栏目键，其他未知字段会被丢弃（例如给灵术传 `效果` 不会保存），每栏按字符串保存并只去首尾空白，缺少的栏目补 `""`。至少要有名称或任意一个栏目非空，否则 400。`fields` 是技能本体；`notes` 始终是个人备注，与 `fields.ps` 等原表栏目互不混写。`favorite` 布尔。`skill` 也可直接放在请求体顶层。

`equipped` 可省略：有限栏位的技能由后端按加入前剩余栏位自动设 `true`（有位）或 `false`（已满但仍保留在技能表）；旧数据缺省按 `true` 读取。`skillCategory` 只有 `yineng` 使用，缺省 `general`，显式 `exclusive` 计作原创专属持有；超过 `floor(level/2)`（或非异能者/不足 3 级）返回 409 `skill_limit_exceeded`。`costChoice` 只用于契约书的可变代偿，见上文。此接口对契约人／秘器师同样先预检：新增技能若导致代价超过可用上限／属性不足，返回 409 `insufficient_payment`，**不插入技能也不增加 revision**；`fields` 的价格文本不合法为可忽略代价时照常加入，无法识别的文字由 `derived.skillCosts.unknown` 暴露。

**旧版自由格式仍兼容**：不传 `professionCode` 时仍接受 `{ "name": "手写绝技", "effect": "自定义效果", "tags": "自创、测试", "notes": "…" }` 并原样保存，网页显示为旧版自由格式；推荐新数据使用结构化格式。需要更新已有技能可用整卡 `PUT` 或删除后重建。

### 从官方技能库原子加入 `POST /api/v1/characters/:id/skills/official`

**这是给骰娘插件最重要的接口。** 只改技能表，不会覆盖网页正在编辑的其他内容。

```json
// 请求
{ "officialSkillId": "mofa-c8a46ad472", "favorite": false, "notes": "插件添加的备注（可选）", "extraTags": ["常用"] }
// 201（首次加入）
{ "character": {…}, "revision": 6, "updatedAt": …,
  "skill": {
    "id": "skill_…", "name": "火球术", "professionCode": "mofa",
    "fields": { "特征": "传承、元素、信仰", "施法时间": "1动作", "施法距离": "100米", "其他条件": "无",
                "释放难度": "22", "持续时间": "立即", "效果": "从你手中或法器顶部凝聚一道火光……", "相关法术&备注": "" },
    "notes": "插件添加的备注（可选）", "favorite": false, "equipped": true, "officialSkillId": "mofa-c8a46ad472"
  },
  "alreadyPresent": false, "officialSkill": {…目录条目…} }
// 200（已经加过，幂等：不会重复加、不会增加 revision、不会改已有备注/收藏）
{ "character": {…}, "revision": 6, "updatedAt": …, "skill": {…已有…}, "alreadyPresent": true, "officialSkill": {…} }
```

- `officialSkillId` 必填；未知 id 返回 404。
- 加入后的技能是角色技能表里的一个普通可编辑对象：`professionCode` 决定它的栏目布局，`fields` 是从官方目录对应职业栏目复制的初始值（包含空的栏目键）；`officialSkillId` 标记来源。网页端可按栏目修改、改个人备注、收藏，不会回写目录或在线原表。
- `notes` 只保存本次传入的个人备注，**不再把目录的 PS/相关法术拼进来**——那些属于 `fields` 的 `ps` / `相关法术&备注` 栏；不传则为 `""`。`extraTags` 会追加到目标职业的 `特征` 栏（武者/魔法师/异能者/秘器师；科技战士与契约人原表没有特征栏，忽略）；不会再把职业名塞进特征。
- 新技能的 `equipped` 由后端按当前角色的剩余栏位决定（`skills/official` 不受客户端 `equipped` 传入影响）：有空位为 `true`，已满为 `false`（`alreadyPresent: false` 仍会成功加入，只是不生效，网页 toast 与列表会提示「未装配」，之后让玩家自行装配）。异能者官方灵术都是 `skillCategory: "general"`。契约人／秘器师的代偿／铸造魂力不足时，本接口返回 409 `insufficient_payment`，**不产生任何写入**；错误消息可直接展示给玩家。
- 结构化角色技能不再带旧版的 `effect` / `tags` / `rawText` 整段 `原始文本（复制用）` 字段；请看 `fields`。请勿假定 `rawText` 与每个栏目一致，它是复制列留存，不是界面显示用的文本源（详见下一节）。
- 同一技能重复调用幂等，适合机器人重试（此时不会更新已有备注/特征/收藏）；想修改副本用整卡 `PUT`。

### 删除角色技能 `DELETE /api/v1/characters/:id/skills/:skillId`

```json
{ "character": {…}, "revision": 7, "updatedAt": …, "removed": { "id": "skill_…", "name": "…" } }
```

---

### 从官方物品库原子加入背包/仓库 `POST /api/v1/characters/:id/items/official`

只改背包或仓库，不会覆盖正在编辑的其他角色字段；同一 `officialItemId` 已存在于背包或仓库时是幂等的。

```json
// 请求：location 可选，默认 backpack；只能是 backpack 或 warehouse
{ "officialItemId": "consumables-0ab50a7e43", "location": "backpack" }
// 201 首次加入
{
  "character": {…},
  "revision": 6,
  "updatedAt": 1798209000000,
  "item": { "id": "item_…", "name": "小还丹", "description": "【小还丹】\n品质：绿色 · 类型：丹药\n售价：5时空币/一瓶10枚\n…", "officialItemId": "consumables-0ab50a7e43" },
  "alreadyPresent": false,
  "location": "backpack",
  "officialItem": {…官方目录里的完整物品…}
}
// 200 已拥有（无论在背包还是仓库）
{ "character": {…}, "revision": 6, "updatedAt": …, "item": {…已有物品…}, "alreadyPresent": true, "existingLocation": "backpack", "officialItem": {…} }
```

- 未知 `officialItemId` → 404；`location` 非 `backpack`/`warehouse` → 400；失败都不会改角色或增加 revision。
- `description` 是给角色自己看的可编辑初始副本：以专用「售价」列为准。`current` 普通物品只写 `售价：…`，不加任何额外标签或说明；旧时代装备会明确写「官方标价（旧时代标价 · 新价格有待商议）」、旧价说明与原表批注。**不自动扣时空币、不改任何账本余额、不回写腾讯文档。**
- 每个官方物品在一个角色里只保留一份副本（背包或仓库）。可用整卡 `PUT` 编辑副本的名称/说明；`officialItemId` 会保留。要再放一份，可先按现有手写物品逻辑自行处理，不在本接口范围。

---

## 官方技能库（只读目录）

目录来源：腾讯文档《技能列表》（fileId `XlHDSkwFZeOc`），已从当前快照规范化，**共 91 条技能**：武者 10、科技战士 8、契约人 6、魔法师 35、异能者 19、秘器师 13；`白板列表` 目前为空（表头保留）。当前 `contentSha256`：`9d4cdf3ba782fe96137657bf98deb8902944dcfcd05f7f582d6380ff13f8925c`。服务端不会修改腾讯文档在线原表。

### 六职业各按原表栏目存储和显示

| 职业 / 技能类型（`professionCode`） | 本职业原表栏目（`fields` 的键，顺序即原表列顺序） |
| --- | --- |
| 武者 · **武技**（`wuzhe`） | 特征、描述、需求、被动效果、主动效果、ps |
| 科技战士 · **预存序列**（`keji`） | 等级、自身需求、设备需求、效果、ps |
| 契约人 · **契约书**（`qiyue`） | 代偿、约束、描述、ps |
| 魔法师 · **魔法**（`mofa`） | 特征、施法时间、施法距离、其他条件、释放难度、持续时间、效果、相关法术&备注 |
| 异能者 · **灵术**（`yineng`） | 特征、学习条件、学派、被动效果、主动效果、ps |
| 秘器师 · **魂技**（`miqi`） | 品质、特征、来源、铸造魂力、消耗、冷却、效果、ps |

每个职业都有自己的一套栏目，不存在所有职业通用的“一段效果”。例如武技把叙事性的「描述」与「被动效果」「主动效果」分开；魔法师是施法参数 + 「效果」+「相关法术&备注」；秘器师还有「品质/来源/铸造魂力/消耗/冷却」；契约人原表的效果文字列名是「描述」并在左侧列出「代偿/约束」。这些布局定义在同源的 [`../src/skill-schema.json`](../src/skill-schema.json)，由快照生成器、后端与前端共同读取；新增/修改栏目时三处一起生效。

**字段来源与不要误用的旧字段**：`fields` 由原表各列直接读取（按表头匹配），不是从「原始文本（复制用）」倒推。`fields` 中可能还保留 `名称` 与 `原始文本（复制用）` 两列原文供溯源，但界面与角色副本只把上表声明栏目当成技能内容。`rawText` 是复制列留存，可能带重复的名称/特征、旧称谓或措辞差异（如复制列写“施放难度”，表头列是“释放难度”），仅用于溯源；它不是主界面显示文本，也不是 schema 字段的来源。

响应里还保留两个便捷投影，均**只由 schema 角色栏目生成**，不是整段原文：
- `effect`：把该职业 `role: "effect"` 的栏目用「栏目名：内容」拼成的阅读文本（如魔法师只有「效果：…」；灵术会依次含「被动效果」「主动效果」）。
- `notes`：该职业 `role: "notes"` 的栏目（`ps`、`相关法术&备注`），没有则 `""`；这与角色技能的**个人备注**不是同一概念。

前端与插件若想完整显示技能，应遍历 `fields` 的职业栏目（顺序、标签与角色见 `/meta` 的 `professions[].fields`）；不要直接显示 `rawText` 或只用 `effect`。`tags` 只来自「特征」栏（无该栏的预存序列/契约书为 `[]`）。

火球术（魔法师）的响应示例：

```json
{
  "id": "mofa-c8a46ad472",
  "name": "火球术",
  "nameRaw": "【火球术】",
  "profession": "魔法师",
  "professionCode": "mofa",
  "skillType": "魔法",
  "tags": ["传承", "元素", "信仰"],
  "fields": {
    "名称": "【火球术】",
    "特征": "传承、元素、信仰",
    "施法时间": "1动作",
    "施法距离": "100米",
    "其他条件": "无",
    "释放难度": "22",
    "持续时间": "立即",
    "效果": "从你手中或法器顶部凝聚一道火光，迅速向目标位置飞去，对周围半径20米内造成8d6的火焰属性魔法伤害，并附加燃烧效果。",
    "原始文本（复制用）": "【火球术】…（原表复制列原文）…"
  },
  "effect": "效果：\n从你手中或法器顶部凝聚一道火光…",
  "notes": "",
  "rawText": "【火球术】\n…（原表复制列原文，可能含名称、特征和整段排版；不直接展示）…",
  "source": { "provider": "tencent-docs", "fileId": "XlHDSkwFZeOc", "fileName": "技能列表", "sheetName": "魔法师", "sheetId": "z5cn8y", "row": 5 }
}
```

`skillType` 在每条官方技能响应中由 `professionCode` 推导；角色自有技能不存这个展示字段，前端同样按 `professionCode` 显示职业与技能类型。

### `GET /api/v1/official-skills`

查询参数：

| 参数 | 说明 |
| --- | --- |
| `q` | 关键词，空格分隔多个词（全部命中）；匹配名称、职业、技能类型、特征、各栏目内容、留存原文与兼容投影；不区分大小写（中文原样匹配） |
| `profession` | 职业名或职业代码，如 `魔法师` 或 `mofa` |
| `tag` | 精确匹配某项特征，如 `诅咒`、`元素` |
| `limit` | 1–200，默认 200 |
| `offset` | 非负整数，默认 0 |

```json
{ "total": 4, "limit": 200, "offset": 0, "items": [ {…官方技能…} ], "snapshot": { "generatedAt": "…", "syncedAt": "…", "contentSha256": "…", "skillCount": 91, "source": { "provider": "tencent-docs", "fileId": "XlHDSkwFZeOc", "title": "技能列表" } } }
```

### `GET /api/v1/official-skills/meta`

返回目录元数据、职业计数、每个职业的 `skillType` 与栏目布局，以及特征计数：

```json
{ "meta": {
  "schemaVersion": 1, "source": {…}, "generatedAt": "…", "syncedAt": "…", "contentSha256": "9d4cdf3…", "skillCount": 91,
  "professions": [
    { "order": 1, "name": "武者", "code": "wuzhe", "count": 10, "skillType": "武技",
      "fields": [
        { "key": "特征", "label": "特征", "role": "tags", "placeholder": "…" },
        { "key": "描述", "label": "描述", "role": "description", "placeholder": "…" },
        { "key": "需求", "label": "需求", "role": "meta", "placeholder": "…" },
        { "key": "被动效果", "label": "被动效果", "role": "effect", "placeholder": "…" },
        { "key": "主动效果", "label": "主动效果", "role": "effect", "placeholder": "…" },
        { "key": "ps", "label": "ps", "role": "notes", "placeholder": "…" }
      ] },
    …科技战士/契约人/魔法师/异能者/秘器师…
    { "order": 7, "name": "白板列表", "code": "baiban", "count": 0, "skillType": "", "fields": [] }
  ],
  "tags": [{ "name": "基础", "count": 12 }, …]
} }
```

`fields[].role` 取值：`tags`（特征标签）、`badge`（品质/等级类徽标）、`meta`（参数格）、`description`（描述正文）、`effect`（效果正文，可多栏）、`notes`（原表备注/相关法术）。栏目的 `key` 是 `fields` 中的键，`label` 是显示名。

### `GET /api/v1/official-skills/:id`

返回 `{ "skill": {…一条官方技能，含 skillType / fields / rawText / source…} }`；用于按 id 取结构性栏目内容、再展示或加入角色。未知 id 返回 404。

### `POST /api/v1/admin/official-skills/sync`（维护用）

用于把新的规范快照原子替换进后端；不是网页日常调用接口。请求体为完整快照或 `{ "snapshot": {…}, "force": false }`。需要后端设置 `SHIXI_ADMIN_TOKEN` 并携带 `X-Shixi-Admin-Token`（或 `Authorization: Bearer …`）；若服务端未设置令牌，则只允许来自回环地址的请求。

```json
// 200
{ "ok": true, "changed": true, "skillCount": 91, "contentSha256": "…", "syncedAt": "…" }
```

相同 `contentSha256` 重复同步返回 `changed: false`。无效快照会 400 且不会破坏原目录。快照指纹覆盖技能内容与职业栏目布局：只要 `src/skill-schema.json` 或表内数据变化，重新生成的哈希就会变，后端启动时会自动重灌目录，**但不会改写角色里已有的技能副本**。

重新生成快照见 [`README`](README.md) 的“更新官方技能库”章节；生成脚本会校验每个职业的必需表头列，缺列时直接报错而不会猜补。也可用 `node src/cli.mjs sync-skills <snapshot.json>` 直接写数据库（需停服或确保无并发写入）。

---

## 官方物品库（只读目录）

目录来源：腾讯文档 [《物品列表》](https://docs.qq.com/sheet/DVnhPbmd3d29yV0NT)（fileId `VxOngwworWCS`）。当前快照共 **27 条有效物品**：消耗品 16、装备-防具 5、装备-饰品 2、装备-枪械 2、装备-法器 1、法术标志物 1；`通用模板` 只有表头、0 条。`装备-防具` 的 A1 表头在原表误写成 `力量10，体质10`，规范化器按列位/数据行将其还原为「名称」；原表其余错误（如品质少括号、名称尾随空格）只去首尾空白并保留原始值，不篡改语义。

### 价格是第一等的数据：三种 status

价格只取原表专用的「售价」列（各子表列位置不同，规范化快照已统一），**绝不会用「原始文本（复制用）」里的文字去覆盖或猜补售价**。快照中，价格按编辑状态分类：

| `price.status` | 数量 | `price.kind` | 含义 / 界面 |
| --- | ---: | --- | --- |
| `current` | 15 | `currency` | **当前有效售价**（页面直接显示「售价」）。14 条消耗品货币定价 + 「比萨斜塔的两枚铁球」550 时空币。当前有效的普通货币标价：详情价格框只有「售价」与金额，列表不加徽标，筛选栏不单列此状态（API 仍可用 `priceStatus=current`）。 |
| `legacy_era` | 10 | `currency` | **旧时代遗物标价 · 新价格有待商议**。当前四个 `装备-*` 子表全部 10 件：防具 5、饰品 2、枪械 2、法器 1。价格来自时空币购买力约合 10 元人民币的旧时期；现购买力约合 100 元，是否调整及新价待作者旗子商议。仍保存数字旧价供查阅，但界面醒目标明「不代表现价、不用于自动结算」，不把它当作当前有效售价。 |
| `non_monetary` | 2 | `non_monetary` | **非卖品 · 非货币标价**。药王金丹 `有期徒刑三个月（？）/1枚`、药王金丹-十年丹 `有期徒刑六个月（？）/1枚`。保留原文/风味，`amount:null`，不参与金额排序、求和或购买计算。 |

`legacy_era` 由价格单元格的批注判定：当前 10 条都带有一致批注「此为旧价格，新价格有待商议（）。」及作者/时间；快照保留 `price.comment` 原文和来源单元格。以后若文档所有者更新价格并清理旧价批注，重新生成快照时对应条目会按新状态与价格更新。**导入器没有针对某件物品（包括戴森作战服）的任何硬编码特判**：售价列写多少就导入多少，勘误由文档侧完成。当前戴森售价列已经是 `1200时空币`（旧时代待议）。

`price` 对象形状：

```json
// 当前有效售价：金额是十进制字符串，不是 JS 浮点数；包装单位原样另存
{ "raw": "1.1时空币/1瓶", "kind": "currency", "status": "current", "amount": "1.1", "currency": "时空币", "per": "1瓶", "source": { "sheetName": "消耗品", "cell": "D9", "column": "D", "cellValue": "1.1时空币/1瓶" } }
// 旧时代装备：保留数值旧价、原表批注和来源；数值只作旧价存档
{ "raw": "1200时空币", "kind": "currency", "status": "legacy_era", "amount": "1200", "currency": "时空币", "per": null, "comment": { "text": "此为旧价格，新价格有待商议（）。", "author": "文档维护者昵称", "createdAt": "2026-09-19T08:58:09Z" }, "source": { "sheetName": "装备-防具", "cell": "D6", "column": "D", "cellValue": "1200时空币" } }
// 非货币
{ "raw": "有期徒刑三个月（？）/1枚", "kind": "non_monetary", "status": "non_monetary", "amount": null, "currency": null, "per": "1枚", "source": { "sheetName": "消耗品", "cell": "D6", "column": "D", "cellValue": "有期徒刑三个月（？）/1枚" } }
```

- 小数金额用字符串保留（`0.1`、`1.1`、`1.5`），不要当整数或四舍五入。
- `/一瓶10枚`、`/1瓶`、`/1枚` 是价格的一部分，不能丢掉；散装/整瓶不能混为同一单位比较。
- `amount` 只对 `kind: "currency"` 非空；插件若展示现价，应区分 `current` 与 `legacy_era`。`pricePolicy.statuses[status]` 提供官方展示文案：`current` 仅 `label: "售价"`，`shortLabel` 与 `description` 均为空串（界面因此不显示任何普通价格徽标或说明）；旧时代/非货币的 `label`（详情）、`shortLabel`（列表徽标）、`description`（旧时代购买力背景与「不代表现价」说明）继续用于醒目警示。
- `rawText` / `fields["原始文本（复制用）"]` 是原表的复制展示文本，历史上曾漏改/滞后于售价列；它只用于全文检索、原文留存，**不是价格的权威来源**。请用 `price.raw/amount/status`。`fields["售价"]` 来自同一售价列。

物品对象（节选）：

```json
{
  "id": "armor-07ba82d121", "name": "戴森研究院官方科技战士标准作战服 基础款", "nameRaw": "【戴森研究院官方科技战士标准作战服 基础款】",
  "sheetName": "装备-防具", "sheetCode": "armor", "kind": "equipment", "kindLabel": "装备", "quality": "蓝色", "type": "柔软防具·轻型",
  "summary": "戴森官方出品的正版防护服…", "effect": "穿戴时，将自身受到的…", "notes": "", "rawText": "…原表复制文本…",
  "price": { "raw": "1200时空币", "kind": "currency", "status": "legacy_era", "amount": "1200", "currency": "时空币", "per": null, "comment": {…}, "source": {…} },
  "fields": { "名称": "【戴森…】", "品质": "蓝色", "类型": "柔软防具·轻型", "售价": "1200时空币", "装备条件": "无", "增益": "敏捷+20，体质+20，力量+10，移动速度上升，长时间运动时体力消耗减少", "弱点率": "0％", "简介": "…", "效果": "…", "原始文本（复制用）": "…" },
  "source": { "provider": "tencent-docs", "fileId": "VxOngwworWCS", "fileName": "物品列表", "sheetName": "装备-防具", "sheetId": "qhdy3h", "row": 6 }
}
```

其他物品的 `fields` 按其子表原列名不同：防具有 `装备条件/增益/弱点率`；饰品、法器有 `坚固度/攻击伤害`；枪械有 `专精需求/属性需求/基础命中率/伤害/装弹量/射程`；消耗品主要是 `简介/效果/PS`。

### `GET /api/v1/official-items`

| 参数 | 说明 |
| --- | --- |
| `q` | 关键词，空格分隔多个词全部命中（AND）；匹配名称、各子表名/类别、品质、类型、简介、效果、PS、原文、售价、价格状态词（如 `旧时代`、`旧价`、`待商议`、`非卖品`、`售价`）以及全部结构化字段 |
| `sheet` | 子表名称或 code：`consumables`、`armor`、`accessories`、`firearms`、`focuses`、`spell-focus`，或 `消耗品` / `装备-防具` 等中文名 |
| `quality` | 精确品质原文，如 `绿色`、`蓝色顶级` |
| `priceStatus` | `current`、`legacy_era`、`non_monetary` 之一；其他值 400。网页筛选栏已不再提供 `current` 选项（普通售价不单独标注或筛选），但这只是 API 的过滤参数，继续保留给插件使用 |
| `limit` / `offset` | 同技能目录：limit 1–200（默认 200），offset 非负整数 |

响应 `{ total, limit, offset, items, snapshot }`。`snapshot` 包含 `generatedAt/syncedAt/contentSha256/itemCount/source/pricePolicy/priceSummary`。当前 `priceSummary = { "current": 15, "legacy_era": 10, "non_monetary": 2 }`。

示例：`GET /api/v1/official-items?priceStatus=legacy_era`（装备旧价 10 条）；`GET /api/v1/official-items?q=药水%20魔力&priceStatus=current`；`GET /api/v1/official-items?sheet=firearms`（2 条枪械）。

### `GET /api/v1/official-items/meta`

返回 `{ "meta": { schemaVersion, source, generatedAt, syncedAt, contentSha256, itemCount, sheets, pricePolicy, priceSummary } }`。`sheets` 包括 7 个子表（含 0 条的 `通用模板`），`pricePolicy.statuses` 是 current/legacy_era/non_monetary 的官方展示文案；其中 `current` 为 `{ "label": "售价", "shortLabel": "", "description": "" }`。当前快照指纹 `39793c7a3ec1863e369422e74a7a221889dc9d5ace4c9f8864963cdf61b66f14`。

### `GET /api/v1/official-items/:id`

返回 `{ "item": {…一条完整官方物品…} }`。物品 id 为稳定内容 id，例如小还丹 `consumables-0ab50a7e43`、戴森 `armor-07ba82d121`；未找到 404。

### `POST /api/v1/admin/official-items/sync`（维护用）

把新版规范物品快照原子替换进后端，请求体为完整快照或 `{ "snapshot": {…}, "force": false }`，和技能同步共用 `SHIXI_ADMIN_TOKEN`/回环限制。相同 `contentSha256` 且目录非空返回 `changed: false`；非法 `kind`、重复 id、非法 price.status/amount 等返回 400 且旧目录不受影响。

```json
{ "ok": true, "changed": true, "itemCount": 27, "contentSha256": "39793c7a…", "syncedAt": "2026-12-26T08:12:22.589Z" }
```

也可重启后端让启动自动检测新快照哈希并重灌目录，或在停服时 `node src/cli.mjs sync-items <official-items.snapshot.json>`。重灌只替换官方目录，**不会改写任何角色背包/仓库里已经加入的副本**——它们保留加入当时的价格说明，玩家可自行编辑。快照生成方式见 [`README.md`](README.md) 与 `scripts/build_official_items_snapshot.py`（只读 xlsx ZIP XML，读取售价列与 threadedComments 批注，纯标准库）。

---

## 代码与实现位置

- `src/store.mjs`：SQLite 表、事务、角色/目录查询。
- `src/character-model.mjs`：角色规范化、默认值、从官方技能按职业栏目生成可编辑副本、旧版自由格式技能兼容、从官方物品生成可编辑背包副本（带价格状态说明）。
- `src/skill-schema.mjs` 与 [`../src/skill-schema.json`](../src/skill-schema.json)：六职业的技能类型名与专属栏目定义；快照生成器、后端和前端共用这一份配置。
- `src/skill-mechanics.mjs`：职业装配上限（含魔法基盘可手填加值 `magicBonusFor`／旧底板预设回退、普通标志物容量 `magicMarkerCapacity`、终端默认容量）、契约人代偿／铸造魂力文本解析（按「精神力／生命值」原文单位分别扣上限）、加入前支付能力检查；前端 [`../src/app.js`](../src/app.js) 内有对应的实时计算，只用于连接后端后的页面展示与交互。
- `src/magic-kit.mjs`：魔法师底板／核心／标志物／额外法术／三类效果记录的规范化与只读投影（`normalizeMagicKitSettings`、`normalizeMagicMarker`、`normalizeGrantedSpell`、`normalizeMarkerEnhancement`、`activeGrantedSpells`）；`MARKER_ENHANCEMENT_KINDS` 为 `grant/feature/casting`，旧 `tag/spell` 迁移为 `feature`、未知类型保留为空；`activeGrantedSpells` 只投影生效且未取消置顶的额外法术。不执行自然语言效果。
- `src/rules.mjs`：基准规则数据加载与派生数值；`computeDerived` 会把上述技能属性代价、直接上限代价与技能属性加成（`skill-tools.js` 的 `collectSkillBonuses`）算入 `hp/sp/attributes/specials`，并返回 `skillCosts`、`skillBonuses` 与 `intelligence` 当前／上限池。`currentIntelligence` 只影响智力自身可消耗值，不影响 `sp` 公式。
- [`../src/skill-tools.js`](../src/skill-tools.js)：前后端共用的纯工具——六职业原文解析（`detectProfession`、`parseSkillText`）、技能数值提及/算式/属性加成识别（`scanSkillEffects`、`resolveSkillEffects`）、加成汇总（`collectSkillBonuses`）与效果状态规范化（`normalizeEffectState`）；由构建步骤内联进 `index.html`，Node 测试可直接 require。
- [`../src/magic-tools.js`](../src/magic-tools.js)：标志物原文解析（`parseMarkerText`：简介/分条效果、无编号旧卡、多标志物候选，效果类型留空等待玩家选）、统一 `feature` 适用检索（目标同时匹配特征与法术名称、忽略名称外括号与别名后缀）、`recoverConsumedHalf` 短休取整；`parseMageSpellText` 保留为委托给 `skill-tools.js` 的兼容入口；由构建步骤内联进 `index.html`，Node 测试可直接 require。
- `src/app.mjs`：HTTP 路由、静态托管；无骰点、无 QQ/OneBot 连接代码。
- `sdk/shixi-client.mjs`：给骰娘插件用的零依赖 Node 客户端（适配层）。
- `scripts/build_official_items_snapshot.py`：物品表导出 xlsx → `official-items.snapshot.json`（售价分类、小数/单位保留、批注与来源单元格保留、无特判）。
- `scripts/build_official_snapshot.py`：技能表导出 xlsx → `official-skills.snapshot.json`；按职业 schema 校验表头并逐列提取 `fields`/`tags`/`effect`/`notes`，保留 `rawText` 仅作溯源。
- `test/mechanics.test.mjs`：代价解析、栏位公式、六职业 API 装配／代价／失败原子性的自动测试（与其它测试一起在 `npm test` / `node --test` 中运行）。
- `test/magic.test.mjs`（8 项）：标志物数据规范化与旧类别迁移、可手填加值及旧预设兼容、解构 9 级 7 栏、可消耗智力与精神力上限口径、标志物额外法术不占位、API 持久化、官方 35 条魔法原文解析、标志物原文解析（标准编号、个人无编号、多候选、未选类别）、统一特征/名称检索与短休计算。
- `test/skill-tools.test.mjs`（11 项）：内置职业栏目与 `skill-schema.json` 一致；官方 91 条原文逐条解析（逐栏核对，已登记原文与表格列不一致的差异）；职业自动识别；个人写法变体（无括号名称、别名标签、效果N、括号备注、未知职业、空原文）；法师解析委托一致性；属性加成识别（仅被动自身无条件句子默认生效、候选附原因）；算式识别（常见句式换算、不可计算的不生成）；数值提及；玩家修改规范化；覆盖/手动条目/失效修改合并；识别效果文本改写与删除/恢复（删除后不参与派生、原技能栏目不变）。`test/skill-bonus.test.mjs`（5 项）：加成生效条件与单条/整项开关、候选开启、手动条目、体质与上限联动、循环与错误诊断、无加成角色与旧版一致、API `/derived` 往返。当前全量 **69 项**自动测试通过。
- `adapters/onebot11/README.md`：OneBot 11 骰娘侧如何调用这份 API（适配约定，不是后端内置 QQ 连接器）。
