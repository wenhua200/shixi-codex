from __future__ import annotations

"""Extract the static rule tables embedded in the 1.3.0 blank sheet.

Usage: python build_reference.py <baseline.xlsx>
Prints a JavaScript assignment to stdout. The original workbook is only read.
"""
import json
import math
import re
import sys
from openpyxl import load_workbook

sys.stdout.reconfigure(encoding="utf-8")


def value(v):
    """Return a display string, unwrapping openpyxl array formulas."""
    if v is None:
        return ""
    if hasattr(v, "text"):
        v = v.text
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).replace("\r\n", "\n").replace("\r", "\n").strip()


def name(v):
    return re.sub(r"[ \t\u00a0]+", " ", value(v)).strip()


def level(v):
    if v is None or value(v) == "":
        return None
    try:
        f = float(v.text if hasattr(v, "text") else v)
        return int(f) if f.is_integer() else f
    except Exception:
        return None


YIXIAN_FEATURE_GROUPS = (
    ("平民", "pingmin", ("逃生方案", "隐蔽专家", "异常狂热粉")),
    ("执法者", "zhifa", ("保卫者", "压制者", "灭绝者")),
    ("变异体", "bianyi", ("伪装", "对决", "显化")),
)
YIXIAN_EXTRA_FEATURE_GROUPS = ["俗世", "异界"]


def split_yixian_origin(origin_groups, origins):
    """Split 异变 origin-71 into the base feature and three identity groups."""
    features = origin_groups.get("异变")
    if not features:
        return
    base = next((f for f in features if f.get("id") == "origin-71"), None)
    if base is None:
        return

    text = base.get("effect", "")
    head_match = re.search(r"\n?…{2,}", text)
    if head_match is None:
        raise ValueError("异变 origin-71 缺少 ………… 分隔符")
    base_effect = text[:head_match.start()].rstrip()

    sections = {}
    section_pattern = re.compile(r"『([^』]+)』\s*(.*?)(?=『[^』]+』|\Z)", re.S)
    feature_pattern = re.compile(r"「([^」]+)」：")
    for section in section_pattern.finditer(text[head_match.end():]):
        identity = section.group(1).strip()
        body = section.group(2)
        markers = list(feature_pattern.finditer(body))
        items = {}
        for i, marker in enumerate(markers):
            end = markers[i + 1].start() if i + 1 < len(markers) else len(body)
            items[marker.group(1).strip()] = body[marker.end():end].strip()
        sections[identity] = items

    rebuilt = {}
    for group_name, group_features in origin_groups.items():
        if group_name != "异变":
            rebuilt[group_name] = group_features
            continue
        # 只保留必获的总述条目，身份专属特性拆到三个新分组。
        rebuilt["异变"] = [{
            "id": base["id"],
            "name": base["name"],
            "required": True,
            "effect": base_effect,
        }]
        for identity, slug, names in YIXIAN_FEATURE_GROUPS:
            items = sections.get(identity, {})
            missing = [n for n in names if not items.get(n)]
            if missing:
                raise ValueError(f"异变（{identity}）缺少特性：{'、'.join(missing)}")
            rebuilt[f"异变（{identity}）"] = [
                {
                    "id": f"origin-71-{slug}-{i}",
                    "name": feature_name,
                    "effect": items[feature_name],
                }
                for i, feature_name in enumerate(names, 1)
            ]
    origin_groups.clear()
    origin_groups.update(rebuilt)

    identity_names = {f"异变（{identity}）" for identity, _, _ in YIXIAN_FEATURE_GROUPS}
    for origin in origins:
        if origin["name"] in identity_names:
            origin["identityGroup"] = origin["name"]
            origin["extraFeatureGroups"] = list(YIXIAN_EXTRA_FEATURE_GROUPS)


def main(path: str) -> None:
    wb = load_workbook(path, data_only=False)

    # ------------------------------------------------------------------ 职业特性
    groups = {}
    order = []
    ws = wb["职业特性"]
    current = None
    for r in range(1, ws.max_row + 1):
        a, b, c = (ws.cell(r, k).value for k in (1, 2, 3))
        if b is not None and value(b) != "" and a is None and c is None:
            current = name(b)
            if current not in groups:
                groups[current] = []
                order.append(current)
            continue
        if current is not None and (b is not None or c is not None):
            groups[current].append({
                "id": f"prof-{r}",
                "name": name(b),
                "level": level(a),
                "effect": value(c),
            })

    # ---------------------------------------------------------------- 故乡特性
    origin_groups = {}
    ws = wb["故乡特性"]
    current = None
    for r in range(1, ws.max_row + 1):
        a, b = (ws.cell(r, k).value for k in (1, 2))
        if a is not None and (b is None or value(b) == ""):
            current = name(a)
            origin_groups[current] = []
            continue
        if current is not None and b is not None:
            origin_groups[current].append({
                "id": f"origin-{r}",
                "name": name(a),
                "effect": value(b),
            })

    # ------------------------------------------------------------------ 编号
    ws = wb["编号"]
    classes = []
    hp_talent = {
        "武者": ["constitution"], "异能者": ["constitution"],
        "魔法师": ["constitution"], "科技战士": ["intelligence"],
        "契约人": ["constitution"], "秘器师": ["constitution", "perception"],
        "传承人": ["constitution"], "超级使用者": ["constitution"],
    }
    hp_extra = {"武者": "constitution", "科技战士": "constitution"}
    sp_talent = {
        "武者": ["perception"], "异能者": ["willpower"],
        "魔法师": ["intelligence"], "科技战士": ["intelligence"],
        "契约人": ["willpower", "temperament"], "秘器师": ["perception"],
        "传承人": ["willpower"], "超级使用者": ["willpower"],
    }
    sp_extra = {"异能者": "intelligence", "魔法师": "intelligence", "科技战士": "intelligence"}
    for r in range(1, 9):
        cls = name(ws[f"B{r}"].value)
        raw_knowledge = value(ws[f"H{r}"].value)
        if "：" in raw_knowledge:
            raw_knowledge = raw_knowledge.split("：", 1)[1]
        elif ":" in raw_knowledge:
            raw_knowledge = raw_knowledge.split(":", 1)[1]
        knowledge = [x.strip() for x in re.split(r"[、，,]", raw_knowledge) if x.strip()]
        classes.append({
            "name": cls,
            "code": int(float(ws[f"C{r}"].value)),
            "hpDescription": value(ws[f"D{r}"].value),
            "spDescription": value(ws[f"E{r}"].value),
            "talentGuide": value(ws[f"F{r}"].value),
            "knowledgeGuide": value(ws[f"G{r}"].value),
            "knowledge": knowledge,
            "coreName": name(ws[f"I{r}"].value),
            "hpTalent": hp_talent[cls],
            "hpExtraAttr": hp_extra.get(cls),
            "spTalent": sp_talent[cls],
            "spExtraAttr": sp_extra.get(cls),
        })

    origins = []
    origin_group_map = {}
    for r in range(61, 76):
        origin = name(ws[f"B{r}"].value)
        if origin.startswith("异界"):
            group = "异界"
        elif origin.startswith("殊途"):
            group = "殊途"
        elif origin.startswith("异变"):
            group = "异变"
        else:
            group = origin if origin in origin_groups else None
        origin_group_map[origin] = group
        origins.append({
            "name": origin,
            "group": group,
            "guide": value(ws[f"E{r}"].value),
        })
    split_yixian_origin(origin_groups, origins)

    def col_range(col, start, end):
        return [name(ws[f"{col}{r}"].value) for r in range(start, end + 1) if name(ws[f"{col}{r}"].value)]

    subclasses = {
        "武者": col_range("B", 16, 20),
        "异能者": col_range("B", 21, 26),
        "魔法师": col_range("B", 27, 31),
        "科技战士": col_range("N", 1, 18),
        "契约人": col_range("B", 41, 44),
        "秘器师": col_range("B", 45, 47),
        "传承人": col_range("B", 48, 49),
        "超级使用者": col_range("M", 1, 18),
    }
    roles = col_range("S", 1, 24)

    data = {
        "baseline": "全时空领域空白角色卡正式版1.3.0.xlsx",
        "schemaVersion": 1,
        "classes": classes,
        "origins": origins,
        "originGroups": origin_group_map,
        "originFeatures": origin_groups,
        "subclasses": subclasses,
        "roles": roles,
        "featureGroups": groups,
        "featureGroupOrder": order,
    }
    print("/* Generated from the public rule tables embedded in the 1.3.0 blank character sheet. */")
    print("window.TIME_SPACE_REFERENCE = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";")


if __name__ == "__main__":
    main(sys.argv[1])
