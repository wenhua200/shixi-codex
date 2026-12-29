#!/usr/bin/env python3
"""Normalize the exported Tencent Docs 「物品列表」 workbook into a stable JSON snapshot.

Only the Python standard library is used: the .xlsx is read as a ZIP of SpreadsheetML XML.
Besides cell values this also reads modern threaded comments, because equipment prices carry
important editorial status notes there ("此为旧价格，新价格有待商议（）。").

Usage:
    python build_official_items_snapshot.py items.xlsx > official-items.snapshot.json
"""
from __future__ import annotations

import hashlib
import json
import posixpath
import re
import sys
import zipfile
from collections import OrderedDict
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from xml.etree import ElementTree as ET

MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships"
NS = {"m": MAIN, "r": REL}

SOURCE_FILE_ID = "VxOngwworWCS"
SOURCE_TITLE = "物品列表"
SOURCE_URL = "https://docs.qq.com/sheet/DVnhPbmd3d29yV0NT"
# The sheet IDs are informative provenance only; rows are matched by sheet name.
SHEET_IDS = {
    "消耗品": "BB08J2",
    "装备-防具": "qhdy3h",
    "装备-饰品": "y37244",
    "装备-枪械": "xajqbw",
    "装备-法器": "r7u3cf",
    "法术标志物": "9ezk3k",
    "通用模板": "2ij0js",
}
SHEET_CODES = {
    "消耗品": "consumables",
    "装备-防具": "armor",
    "装备-饰品": "accessories",
    "装备-枪械": "firearms",
    "装备-法器": "focuses",
    "法术标志物": "spell-focus",
    "通用模板": "template",
}
KIND_LABELS = {
    "consumable": "消耗品",
    "equipment": "装备",
    "spell-marker": "法术标志物",
}
RAW_HEADER_PREFIX = "原始文本"
IGNORED_HEADER_PREFIXES = ("前面玩意",)  # formatting note, not item data
CURRENCY = "时空币"

# Price policy confirmed by the project owner on 2026-12-26:
# - only equipment prices carrying the old-price thread comment are legacy-era prices,
#   and legacy-era / non-monetary prices need explicit labels and explanations;
# - ordinary current-era currency prices are displayed simply as 售价 with no extra badge;
# - quirky non-currency "prices" stay verbatim and are never treated as amounts.
PRICE_POLICY = {
    "currency": CURRENCY,
    "statuses": {
        "current": {
            "label": "售价",
            "shortLabel": "",
            "description": "",
        },
        "legacy_era": {
            "label": "旧时代标价 · 新价格有待商议",
            "shortLabel": "旧时代标价 · 新价待议",
            "description": "这是旧时代遗物的遗留标价：当时时空币购买力约合 10 元人民币，现购买力约合 100 元人民币。是否按约 ×10 调整、新价格是多少，均待作者旗子日后商议；本价格仅作旧价存档，不代表现价，不用于自动结算。",
        },
        "non_monetary": {
            "label": "非卖品 · 非货币标价",
            "shortLabel": "非卖品 · 非货币标价",
            "description": "原表将物品标为非卖品、不可交易，其标价是风味叙事而非货币金额。原句照录，不参与任何金额计算。",
        },
    },
}

LEGACY_MARKERS = ("旧价格", "旧时代", "新价格有待商议")


def normalize_header(value: str) -> str:
    return re.sub(r"\s+", " ", str(value or "").replace("\u3000", " ")).strip()


def clean_value(value) -> str:
    if value is None:
        return ""
    text = str(value).replace("\r\n", "\n").replace("\r", "\n")
    # Internal line breaks are meaningful; only trim outer whitespace.
    return text.strip()


def normalize_name(raw: str) -> str:
    name = clean_value(raw)
    changed = True
    while changed:
        changed = False
        for left, right in (("【", "】"), ("〖", "〗"), ("[", "]")):
            if name.startswith(left) and name.endswith(right):
                name = name[len(left):-len(right)].strip()
                changed = True
    return re.sub(r"[ \t]+", " ", name).strip()


def column_index(reference: str) -> int:
    letters = re.match(r"[A-Za-z]+", reference).group(0).upper()
    result = 0
    for char in letters:
        result = result * 26 + ord(char) - 64
    return result - 1


def column_letters(index: int) -> str:
    index += 1
    letters = ""
    while index:
        index, remainder = divmod(index - 1, 26)
        letters = chr(65 + remainder) + letters
    return letters


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def resolve_target(base: str, target: str) -> str:
    if target.startswith("/"):
        return target.lstrip("/")
    return posixpath.normpath(posixpath.join(base, target))


def read_xlsx(path: Path):
    """Return (sheets, comments_by_sheet).

    sheets: list of (title, rows) where rows are cell-string lists with header first.
    comments_by_sheet: {sheet title: {cell ref: {text, author, createdAt}}}.
    """
    with zipfile.ZipFile(path) as archive:
        names = set(archive.namelist())
        shared: list[str] = []
        if "xl/sharedStrings.xml" in names:
            root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            for item in root.findall("m:si", NS):
                shared.append("".join(t.text or "" for t in item.findall(".//m:t", NS)))

        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        relationships = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
        rel_targets = {}
        for relation in relationships.findall(f"{{{PKG_REL}}}Relationship"):
            rel_targets[relation.attrib["Id"]] = resolve_target("xl", relation.attrib["Target"])

        people = {}
        if "xl/persons/person.xml" in names:
            persons_root = ET.fromstring(archive.read("xl/persons/person.xml"))
            for person in persons_root.iter():
                if local_name(person.tag) == "person":
                    people[person.attrib.get("id", "")] = person.attrib.get("displayName", "")

        result = []
        comments_by_sheet = {}
        for sheet in workbook.findall("m:sheets/m:sheet", NS):
            title = sheet.attrib["name"]
            target = rel_targets[sheet.attrib[f"{{{REL}}}id"]]
            root = ET.fromstring(archive.read(target))
            parsed_rows = []
            columns = 0
            for row in root.findall("m:sheetData/m:row", NS):
                cells = {}
                for cell in row.findall("m:c", NS):
                    ref = cell.attrib.get("r") or "A1"
                    kind = cell.attrib.get("t")
                    value = ""
                    if kind == "inlineStr":
                        value = "".join(t.text or "" for t in cell.findall(".//m:t", NS))
                    else:
                        vnode = cell.find("m:v", NS)
                        if vnode is not None and vnode.text is not None:
                            value = vnode.text
                            if kind == "s":
                                try:
                                    value = shared[int(value)]
                                except (ValueError, IndexError):
                                    value = ""
                    if value != "":
                        idx = column_index(ref)
                        cells[idx] = value
                        columns = max(columns, idx + 1)
                if any(clean_value(v) != "" for v in cells.values()):
                    parsed_rows.append((int(row.attrib.get("r", len(parsed_rows) + 1)), cells))
            rows = [[cells.get(index, "") for index in range(columns)] for _, cells in parsed_rows]
            result.append((title, rows))

            # Modern threaded comments live beside a worksheet, linked through its .rels.
            sheet_base, sheet_file = posixpath.split(target)
            rels_path = posixpath.join(sheet_base, "_rels", sheet_file + ".rels")
            if rels_path not in names:
                continue
            sheet_rels = ET.fromstring(archive.read(rels_path))
            for relationship in sheet_rels.findall(f"{{{PKG_REL}}}Relationship"):
                rel_type = relationship.attrib.get("Type", "")
                if "threadedcomment" not in rel_type.lower():
                    continue
                comments_target = resolve_target(sheet_base, relationship.attrib["Target"])
                if comments_target not in names:
                    continue
                comments_root = ET.fromstring(archive.read(comments_target))
                sheet_comments = {}
                for node in comments_root.iter():
                    if local_name(node.tag) != "threadedComment":
                        continue
                    # Threaded comment text is stored directly in <text> (unlike cell rich text,
                    # which uses <t> runs), so take all text nodes under the comment.
                    text = "".join(node.itertext()).strip()
                    sheet_comments[node.attrib.get("ref", "")] = {
                        "text": text,
                        "author": people.get(node.attrib.get("personId", ""), ""),
                        "createdAt": node.attrib.get("dT", ""),
                    }
                comments_by_sheet[title] = sheet_comments
        return result, comments_by_sheet


def parse_price(raw_price: str, comment: dict | None) -> dict:
    """Classify a price string without inventing meaning the source doesn't carry."""
    raw_price = clean_value(raw_price)
    legacy = bool(comment and any(marker in comment["text"] for marker in LEGACY_MARKERS))
    currency_match = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)时空币(?:/(.+))?", raw_price)
    if currency_match:
        amount_text, per = currency_match.groups()
        # Keep decimals exact. Decimal validates the literal and lets us normalise harmless zeros.
        amount = format(Decimal(amount_text).normalize(), "f")
        price = {
            "raw": raw_price,
            "kind": "currency",
            "status": "legacy_era" if legacy else "current",
            "amount": amount,
            "currency": CURRENCY,
            "per": per or None,
        }
    else:
        per = raw_price.rsplit("/", 1)[1] if "/" in raw_price else None
        price = {
            "raw": raw_price,
            "kind": "non_monetary",
            "status": "non_monetary",
            "amount": None,
            "currency": None,
            "per": per,
        }
    if comment:
        price["comment"] = dict(comment)
    return price


def build_snapshot(xlsx: Path) -> dict:
    sheets, comments_by_sheet = read_xlsx(xlsx)
    items = []
    sheet_meta = []
    seen_ids: dict[str, int] = {}
    for order, (sheet_title, rows) in enumerate(sheets, 1):
        code = SHEET_CODES.get(sheet_title, "sheet" + str(order))
        count = 0
        if rows:
            headers = [normalize_header(x) for x in rows[0]]
            # The armor sheet's A1 header was accidentally overwritten with "力量10，体质10".
            # Column A is still the item name, as shown by every data row and every other sheet.
            if sheet_title == "装备-防具":
                headers[0] = "名称"
            if any(h in ("售价", "价格") for h in headers):
                price_idx = next(i for i, h in enumerate(headers) if h in ("售价", "价格"))
            else:
                raise ValueError(f"{sheet_title}: cannot locate price column")
            comments = comments_by_sheet.get(sheet_title, {})
            for row_number, raw_row in enumerate(rows[1:], 2):
                row = [clean_value(x) for x in raw_row]
                fields = OrderedDict()
                for idx, header in enumerate(headers):
                    if not header or header.startswith(IGNORED_HEADER_PREFIXES):
                        continue
                    value = row[idx] if idx < len(row) else ""
                    if value != "":
                        fields[header] = value
                name_raw = fields.get("名称", "")
                if not name_raw:
                    continue
                name = normalize_name(name_raw)
                if not name:
                    continue

                price_cell = f"{column_letters(price_idx)}{row_number}"
                source_price_value = row[price_idx] if price_idx < len(row) else ""
                comment = comments.get(price_cell)
                # Single rule: use the dedicated price column exactly as written. The
                # 「原始文本（复制用）」 copy can lag behind the price column and is never
                # used to override it. Fixes belong in the source document, not the importer.
                price = parse_price(source_price_value, comment)
                price["source"] = {
                    "sheetName": sheet_title,
                    "cell": price_cell,
                    "column": column_letters(price_idx),
                    "cellValue": source_price_value,
                }

                kind = "equipment" if sheet_title.startswith("装备-") else ("spell-marker" if sheet_title == "法术标志物" else "consumable")
                seed = f"{code}\0{name_raw}"
                base_id = code + "-" + hashlib.sha1(seed.encode("utf-8")).hexdigest()[:10]
                seen_ids[base_id] = seen_ids.get(base_id, 0) + 1
                item_id = base_id if seen_ids[base_id] == 1 else base_id + "-" + str(seen_ids[base_id])
                items.append({
                    "id": item_id,
                    "name": name,
                    "nameRaw": name_raw,
                    "sheetName": sheet_title,
                    "sheetCode": code,
                    "kind": kind,
                    "kindLabel": KIND_LABELS[kind],
                    "quality": fields.get("品质", ""),
                    "type": fields.get("类型", ""),
                    "summary": fields.get("简介", ""),
                    "effect": fields.get("效果", ""),
                    "notes": fields.get("PS", ""),
                    "rawText": fields.get(RAW_HEADER_PREFIX + "（复制用）", ""),
                    "price": price,
                    "fields": fields,
                    "source": {
                        "provider": "tencent-docs",
                        "fileId": SOURCE_FILE_ID,
                        "fileName": SOURCE_TITLE,
                        "sheetName": sheet_title,
                        "sheetId": SHEET_IDS.get(sheet_title, ""),
                        "row": row_number,
                    },
                })
                count += 1
        sheet_meta.append({"order": order, "name": sheet_title, "code": code, "count": count})

    content = {"items": items, "pricePolicy": PRICE_POLICY, "sheets": sheet_meta}
    canonical = json.dumps(content, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return {
        "schemaVersion": 1,
        "kind": "shixi-official-items",
        "source": {
            "provider": "tencent-docs",
            "fileId": SOURCE_FILE_ID,
            "title": SOURCE_TITLE,
            "url": SOURCE_URL,
            "sheets": [name for name, _ in sheets],
        },
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "contentSha256": digest,
        "itemCount": len(items),
        "sheets": sheet_meta,
        "pricePolicy": PRICE_POLICY,
        "items": items,
    }


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python build_official_items_snapshot.py <items.xlsx>")
    snapshot = build_snapshot(Path(sys.argv[1]))
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    json.dump(snapshot, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
