# OneBot 11 骰娘插件对接层

这一层是**对接契约 + 客户端 SDK + 示例**，不是“后内置了一个 QQ 机器人”。  
按约定：本仓库的后端不接收 OneBot 11 事件、不调用 OneBot 11 API、不保存 QQ 号与角色的对应关系，也不做骰点规则。你已有的骰娘继续负责收发 QQ 消息；它那边的插件通过下面的客户端调用本后端。

```text
QQ 群消息
  │
  ▼
OneBot 11 实现（NapCatQQ / LLOneBot 等，由你的骰娘连接）
  │  OneBot 11 事件
  ▼
你已有的骰娘 ── 它的插件（以后在骰娘那边写）
  │  ① 由 QQ 号找到 characterId（由插件自己维护）
  │  ② 调用 ShixiClient / HTTP API
  ▼
时隙卡册后端（http://127.0.0.1:8787）
  │
  ├─ SQLite：角色卡（与浏览器网页共用同一份数据）
  └─ 官方技能目录（腾讯文档技能表快照）
```

**当前状态**：后端、SDK、接口文档与 CORS/协议无关的 HTTP 层已经准备好，真实 QQ/OneBot 适配未连接、未测试——这是骰娘插件侧的下一步工作，不是本后端的运行依赖。

## 适配层给插件的能力

| 插件想做的事 | SDK 方法（`server/sdk/shixi-client.mjs`） | HTTP |
| --- | --- | --- |
| 检查后端在线 | `health()` | `GET /api/v1/health` |
| 列出角色摘要 | `listCharacters()` | `GET /api/v1/characters` |
| 按角色 id 取完整角色 | `getCharacter(id)` | `GET /api/v1/characters/{id}` |
| 取已算好的属性、生命、精神力等 | `getDerived(id)` | `GET /api/v1/characters/{id}/derived` |
| 找官方技能 | `searchOfficialSkills({q,profession,tag})` / `getOfficialSkill(id)` | `GET /api/v1/official-skills` |
| **把官方技能直接加到角色** | `addOfficialSkill(characterId, officialSkillId, opts)` | `POST /api/v1/characters/{id}/skills/official` |
| 找官方物品（可按子表/价格状态） | `searchOfficialItems({q,sheet,priceStatus})` / `getOfficialItem(id)` | `GET /api/v1/official-items` |
| **把官方物品加入角色背包或仓库** | `addOfficialItem(characterId, officialItemId, {location})` | `POST /api/v1/characters/{id}/items/official` |
| 加一条手写技能 | `addSkill(id, skill)` | `POST /api/v1/characters/{id}/skills` |
| 删一条角色技能 | `removeSkill(id, skillId)` | `DELETE /api/v1/characters/{id}/skills/{skillId}` |
| 整卡修订（少用，需处理并发） | `getCharacter` → 改 → `updateCharacter(id, c, {baseRevision})` | `PUT /api/v1/characters/{id}` |

完整字段、错误码、修订冲突说明见 [`../../API.md`](../../API.md)。  
SDK 零依赖、ESM、Node ≥18，位置：`server/sdk/shixi-client.mjs`。

### 职业技能机制：插件读取／写入要点

- 角色多了 `skillSettings`：`magicBase`（魔法师底板，默认 `other`／+0，另有魔导书+3、沙盘+5、水晶球+3、权杖+3）、`terminalSlots`（科技战士终端容量，`null` 表示 2 级起默认 4）。**没有全局支付来源／血契选项**；旧版可能传入的 `contractPayment` 会被规范化丢弃。
- 结构化技能多了 `equipped`（装配生效状态，旧数据缺省为 `true`）；异能者另有 `skillCategory: "general" | "exclusive"`；契约书可变代偿另有可选 `costChoice`。装配上限为：武者=等级；魔法师=等级+底板加值；科技战士=终端容量（2级起，默认4）；异能者通用生效=`floor(等级/2)`（4级起）、专属原创持有=`floor(等级/2)`（3级起）。详情见 [`../../API.md`](../../API.md#技能装配与代价角色卡实际生效的规则)。
- **`getDerived` 的 `hp` / `sp` 是「当前值 / 上限」的可消耗池**：`total` 与 `max` 都是**已扣技能代价后的可用上限**，`current` 是当前可消耗值。展示时用 `${hp.current}/${hp.total}`（或 `${hp.current}/${hp.max}`），例如 `10/27`，不要只显示一个数，也不要拿旧记录或自己重新加总。契约代偿、铸造魂力从上限直接扣（契约书的 `fields.代偿` 原文写 `精神力` 就扣精神上限，写 `生命值` 就扣生命上限，要视作血契直接把文字改成生命值，卡不设全局开关或等级锁）；**它们不是只扣当前值，只要技能还在就持续占用上限，不会随休息回复，卸下／删除技能或改小代价才释放**。属性代偿会让 `attributes.<key>.total` 变低。角色原始字段 `currentHp` / `currentSp` 是玩家消耗后的记录，`null` 表示满值跟随上限；技能代价不会改写它，恢复上限时保留已消耗量。`hp/sp.cost`、`costExceeded`、`skillCosts` 可判断支付是否超限；`skillCosts.unknown` 表示技能文字中有未自动识别的代偿，需要按原表人工处理。
- **加入官方技能除了可能 404/幂等问题，还可能因支付不起返回 409 `insufficient_payment`**。这时技能**没有加入**，消息可直接给玩家看；不要当网络错误重试，也不要把它当 `revision_conflict`。成功加入但 `result.skill.equipped === false` 表示已学会但栏位已满、目前未装配（可提示玩家在网页技能列表自行装配）；`result.skill.skillCategory` 可用于显示通用/专属。
- 给武者、魔法师、科技战士或异能者选／换装配时，使用整卡 `PUT` 改对应技能的 `equipped`（以及异能者 `skillCategory`、角色 `skillSettings`）。技能上限和扣除是确定规则，建议还是让玩家在网页的「技能列表」职业适配面板操作；机器人无需自行实现装配逻辑。

## 最小示例（骰娘插件侧）

以下只是**插件内部如何调用**的示例，不是 OneBot 协议实现；`你的骰娘` 的事件注册、`QQ→角色 id` 存储、发送回复的 API 都由骰娘决定。

```js
// 以 Node.js 骰娘为例：把它放到你的插件目录，并调整 import 路径。
import { ShixiClient, ShixiApiError } from './shixi-client.mjs';

const sheetApi = new ShixiClient({ baseUrl: 'http://127.0.0.1:8787', timeoutMs: 5000 });

// 骰娘插件自己拥有的一组命令处理函数，示意。
export async function onCharacterCommand(messageEvent, args) {
  // ① 不在本后端的职责：把 OneBot 11 的发送者 QQ 换成角色 id。
  //    例如用你自己的 JSON 文件/数据库记录 groupMember.qq -> characterId。
  const characterId = await yourOwnQqBinding.get(messageEvent.user_id);
  if (!characterId) return '你还没有绑定角色卡。';

  try {
    // ② 只读：取角色与后端已经算好的合计。后端不会替你掷骰或裁定。
    const [{ character, revision }, { derived }] = await Promise.all([
      sheetApi.getCharacter(characterId),
      sheetApi.getDerived(characterId),
    ]);
    return `${character.profile.name}（${derived.class || '未定职业'} Lv.${derived.level}） 生命 ${derived.hp.current}/${derived.hp.max} 精神力 ${derived.sp.current}/${derived.sp.max}`;
  } catch (error) {
    if (error instanceof ShixiApiError) return `角色卡后端暂时不可用：${error.message}`; // ✓ 在骰娘侧给出提示
    throw error;
  }
}

// 另一个示意命令：/官方技能 火球术@星澜，或插件解析成 id 后调用。
export async function onAdoptOfficialSkill(messageEvent, characterId, officialSkillId) {
  try {
    const result = await sheetApi.addOfficialSkill(characterId, officialSkillId, {
      notes: '由 QQ 骰娘插件加入', // 可选
      extraTags: [],               // 可选
    });
    return result.alreadyPresent
      ? `「${result.skill.name}」已经在角色技能表里了。`
      : `已将「${result.skill.name}」加入角色技能表（修订 ${result.revision}）。`;
  } catch (error) {
    if (error instanceof ShixiApiError) return `加入失败：${error.message}（${error.code}）`;
    throw error;
  }
}
```

如果骰娘不是 Node.js，直接让 HTTP 客户端调用 [`API.md`](../../API.md) 中的相同端点即可，行为一致。

## 给插件作者的重要约定

1. **QQ 身份映射不在后端**。`characterId` 是后端唯一身份；一个 QQ 号绑哪张角色卡、群里谁能编辑/查看、白名单/权限，全部由骰娘插件自己处理。后端没有 `qq / user_id / group_id` 字段。
2. **骰点与检定不在后端**。`/derived` 只返回加法算好的属性/生命/精神力/特殊属性等固定数字；投骰、成功等级、大成功/大失败、检定规则、输出排版由骰娘侧实现。不要期待这里提供 `.r`、`.ra` 等命令。
3. **从官方库加技能时优先用原子接口 `addOfficialSkill`**。它只改技能表、不会覆盖网页刚输入的其他字段；同一个技能重试也不会重复添加（`alreadyPresent: true`），也不会重复扣代偿／铸造魂力。返回/读取的技能是结构化副本：`professionCode` 决定职业格式，`fields` 保存该职业各原表栏目的独立文本（例如魔法师有 特征/施法时间/施法距离/其他条件/释放难度/持续时间/效果/相关法术&备注），`notes` 只是本次传入的个人备注，不再混入原表 `ps` 或相关法术。不要期待结构化技能有旧版的 `effect` / `tags` / `rawText` 整段文字。返回还包含 `equipped`、异能者 `skillCategory`；契约人／秘器师支付不足时接口报 409 `insufficient_payment` 且未加入，若 `equipped` 为 `false` 只表示已加入但当前未装配。
4. **修改整张角色卡时**先 `getCharacter` 拿到 `revision`，修改后 `updateCharacter(id, character, {baseRevision: revision})`。若返回 `ShixiApiError.status === 409 && code === 'revision_conflict'`，重新取最新角色再重放改动；不要用旧快照无脑覆盖。  
   写入的 `character` 应尽量传回完整的 `character` 对象（不是只包含改动的片段）。
5. **网页修改与插件读取共用 SQLite**。网页自动保存到后端后，插件下一次 `GET` 就能看到最新结果；插件原子加入技能/物品后，网页刷新即可看到。当前没有 SSE/WebSocket 主动推送、也没有 QQ 主动通知——需要“改完立即发到群里”的体验时，由骰娘插件/机器人侧自己轮询或在自己的命令响应里处理。
6. **插件应是可重试的**。加技能、加官方物品接口都是幂等的；其他写操作若超时，先重新读取确认是否已经生效，再决定重试。
7. **后端地址**默认 `http://127.0.0.1:8787`。骰娘与后端不在同一台机器时，把 `SHIXI_HOST=0.0.0.0` 配置到可信内网并自行加防火墙/反向代理保护；后端没有通用登录鉴权，不要直接暴露公网。
8. **展示官方物品价格时必须读 `item.price.status`**：`current` 是当前有效售价（界面直接显示为「售价」，不需要额外标签或说明）；`legacy_era` 是旧时代遗物标价（需要特别标注，新价格待商议，不代表现价，不要当作确定报价或自动扣款依据）；`non_monetary` 是非卖品趣味原句，`amount` 为 `null`。一律显示 `price.raw` 原文（十进制金额别四舍五入、别丢掉 `/一瓶10枚` 等包装单位），不要把旧价或非货币文案自行换算成现价。`addOfficialItem` 只把物品副本和价格状态说明写入背包/仓库，**不会扣角色时空币或记录购买流水**；要扣款/奖励是骰娘插件自己的业务，使用角色账本接口前需自行处理。
9. **展示技能必须按职业读取各自栏目，并注意装配／代价不是展示栏**。六职业的技能类型名与栏目定义见 [`API.md`](../../API.md) 的「官方技能库」表或 `getOfficialSkillMeta().professions[].fields`：武者=武技、科技战士=预存序列、契约人=契约书、魔法师=魔法、异能者=灵术、秘器师=魂技。用 `fields` 按栏目展示；`item.skillType` 是官方目录的派生展示字段，角色技能里没有存它，可由 `professionCode` 查表。`rawText` 只是原表「原始文本（复制用）」留存，可能重复名称/特征或措辞滞后，**不要拿它或 `effect` 当完整技能正文**；`effect` 仅是 effect 栏目的便捷拼接。旧版自由格式技能（无 `professionCode`，有 `effect`）继续兼容，展示时应判断格式。角色技能的 `equipped`／`skillCategory`／`costChoice` 是机制字段，不属于 `fields`；只显示已装配或生效的技能时请按职业查 `equipped`／`skillCategory`（契约人与秘器师没有单独的装配栏位选择，其代价随技能计入派生，所有已知技能都受代价约束）；生命／精神力的当前值、上限与属性代价以 `derived.hp.current/max`、`derived.sp.current/max` 为准。修改角色自己的技能（增删改某栏）要走整卡 `PUT` 并自行处理乐观锁，`addOfficialSkill` 只负责整项加入；支付不足可能返回 `insufficient_payment`，原因与超限明细在错误的 `details` 中。

## 之后在骰娘那边联调时的检查清单

- [ ] 骰娘插件已能访问 `GET /api/v1/health` 并得到 `status: "ok"`。
- [ ] 已完成 QQ 号/群友与 `characterId` 的绑定（插件自己的表）。
- [ ] 能读取角色与派生数据；没有把投骰逻辑写进本后端。
- [ ] 用 `searchOfficialSkills` 找到技能 id，再 `addOfficialSkill`；重复调用返回 `alreadyPresent: true`。加入后检查 `professionCode` 和 `fields` 与原表该职业栏目一致：武技有描述/需求/被动效果/主动效果，魔法师有施法参数格与效果，灵术有学派与被动/主动效果，契约书有代偿/约束/描述，预存序列有等级/自身需求/设备需求，魂技有品质/来源/铸造魂力/消耗/冷却；`notes` 没有把原表 `ps` 或相关法术拼进来。
- [ ] 确认插件按「当前 / 上限」展示 `derived.hp.current` / `derived.hp.max` 与 `derived.sp.current` / `derived.sp.max`（`max` 等于兼容字段 `total`，都已扣契约代偿／铸造魂力）而不是自行加总或把 `current` 当成上限；契约人／秘器师用不足资源加入技能时能显示 409 `insufficient_payment` 的可读消息且不会加入；加入成功但 `skill.equipped === false` 时能提醒玩家自己去「技能列表」装配。读取异能者技能能区分 `skillCategory` 的 `general` / `exclusive`。
- [ ] 用 `searchOfficialItems` 找到物品 id（如小还丹 `consumables-0ab50a7e43`），再 `addOfficialItem(charId, id, {location: 'backpack'})`；重复调用返回 `alreadyPresent: true`；普通物品副本只写 `售价：…`，旧时代装备与药王金丹的价格状态文案没有被插件误写成当前有效售价金额。
- [ ] 网页刷新看到插件加入的技能和物品副本；网页编辑后，插件下一次查询看到变化。
- [ ] 遇到 409 时重新取最新修订，而不是覆盖；遇到网络错误/503/404 时给出可读提示。
- [ ] 若需要主动发群消息（例如“网页改了角色，通知群里”），对接的是骰娘自己的 OneBot 11 发送能力；本后端不会连接 OneBot。

本仓库没有实现 OneBot 11 的反向 WebSocket 服务或 QQ 事件解析器，这是刻意的职责边界，不是遗漏；之后在骰娘项目里按上面的适配层写插件即可。
