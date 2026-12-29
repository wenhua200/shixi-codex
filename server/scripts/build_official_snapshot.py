#!/usr/bin/env python3
"""Normalize the exported Tencent Docs 「技能列表」 workbook into a stable JSON snapshot.

Only reads the .xlsx as a ZIP of SpreadsheetML XML (no openpyxl style parsing), because
the Tencent Docs export contains custom fill nodes that openpyxl does not accept.

Usage:
    python build_official_snapshot.py skills.xlsx > official-skills.snapshot.json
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
from pathlib import Path
from xml.etree import ElementTree as ET

MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships"
NS = {"m": MAIN, "r": REL}

SOURCE_FILE_ID = "XlHDSkwFZeOc"
SOURCE_TITLE = "技能列表"

PROFESSION_CODES = OrderedDict([
    ("武者", "wuzhe"),
    ("科技战士", "keji"),
    ("契约人", "qiyue"),
    ("魔法师", "mofa"),
    ("异能者", "yineng"),
    ("秘器师", "miqi"),
    ("白板列表", "baiban"),
])
SHEET_IDS = {
    "wuzhe": "tqf1h4",
    "keji": "607xfo",
    "qiyue": "2f6qo1",
    "mofa": "z5cn8y",
    "yineng": "oeb2zv",
    "miqi": "jd2kf9",
    "baiban": "prxgd8",
}

# Header aliases and fields that are metadata, not body copy.
NAME_HEADERS = {"名称"}
PS_HEADERS = {"ps"}
RAW_HEADER_PREFIX = "原始文本"
IGNORED_HEADER_PREFIXES = (
    "前面玩意",  # sheet author's formatting note, not skill data
)
RELATED_HEADERS = ("相关法术&备注",)
SKILL_SCHEMA_PATH = Path(__file__).resolve().parents[2] / "src" / "skill-schema.json"


def normalize_header(value: str) -> str:
    return re.sub(r"\s+", " ", str(value or "").replace("\u3000", " ")).strip()


def clean_value(value: str | None) -> str:
    if value is None:
        return ""
    text = str(value).replace("\r\n", "\n").replace("\r", "\n")
    # Keep intentional internal line breaks; only remove outer whitespace.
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


def split_tags(raw: str) -> list[str]:
    return [x.strip() for x in re.split(r"[,，、;；]+", clean_value(raw)) if x.strip()]


def column_index(reference: str) -> int:
    letters = re.match(r"[A-Za-z]+", reference).group(0).upper()
    result = 0
    for char in letters:
        result = result * 26 + ord(char) - 64
    return result - 1


def read_xlsx(path: Path) -> list[tuple[str, list[list[str]]]]:
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        shared: list[str] = []
        if "xl/sharedStrings.xml" in names:
            root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            for item in root.findall("m:si", NS):
                shared.append("".join(t.text or "" for t in item.findall(".//m:t", NS)))

        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        relationships = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
        rel_targets = {}
        for relation in relationships.findall(f"{{{PKG_REL}}}Relationship"):
            target = relation.attrib["Target"]
            if target.startswith("/"):
                resolved = target.lstrip("/")
            elif target.startswith("xl/"):
                resolved = target
            else:
                resolved = posixpath.normpath(posixpath.join("xl", target))
            rel_targets[relation.attrib["Id"]] = resolved

        result: list[tuple[str, list[list[str]]]] = []
        for sheet in workbook.findall("m:sheets/m:sheet", NS):
            title = sheet.attrib["name"]
            target = rel_targets[sheet.attrib[f"{{{REL}}}id"]]
            root = ET.fromstring(archive.read(target))
            rows: list[list[str]] = []
            columns = 0
            parsed_rows: list[tuple[int, dict[int, str]]] = []
            for row in root.findall("m:sheetData/m:row", NS):
                cells: dict[int, str] = {}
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
            for _, cells in parsed_rows:
                rows.append([cells.get(index, "") for index in range(columns)])
            result.append((title, rows))
        return result


def load_skill_schema(path: Path = SKILL_SCHEMA_PATH) -> dict:
    """Load the shared per-profession field layouts (same file the app/server use)."""
    with path.open("r", encoding="utf-8-sig") as handle:
        schema = json.load(handle)
    for profession in schema.get("professions", []):
        if not profession.get("code") or not profession.get("fields"):
            raise ValueError(f"职业格式配置缺少 code/fields: {profession.get('name')}")
    return schema


def build_snapshot(xlsx: Path) -> dict:
    sheets = read_xlsx(xlsx)
    schema = load_skill_schema()
    layouts = {profession["code"]: profession for profession in schema.get("professions", [])}
    professions = []
    skills = []
    seen_ids: dict[str, int] = {}
    for order, (sheet_title, rows) in enumerate(sheets, 1):
        if not rows:
            continue
        headers = [normalize_header(x) for x in rows[0]]
        code = PROFESSION_CODES.get(sheet_title, "sheet" + str(order))
        layout = layouts.get(code)
        # Each profession has its own original columns. Fail loudly if the workbook no longer
        # matches the configured layout instead of silently guessing with the raw copy text.
        if layout is not None:
            missing = [field["key"] for field in layout["fields"] if field["key"] not in headers]
            if missing:
                raise SystemExit(f"工作表「{sheet_title}」缺少职业格式所需的列：{missing}；请检查源表表头或更新 skill-schema.json")
        count = 0
        for row_number, raw_row in enumerate(rows[1:], 2):
            row = [clean_value(x) for x in raw_row]
            # Preserve original header keys but trim the accidental leading ideographic spaces.
            fields = OrderedDict()
            for idx, header in enumerate(headers):
                if not header or header.startswith(IGNORED_HEADER_PREFIXES):
                    continue
                value = row[idx] if idx < len(row) else ""
                if value == "":
                    continue
                fields[header] = value
            name_raw = next((fields.get(h, "") for h in NAME_HEADERS if fields.get(h, "")), "")
            if not name_raw:
                continue
            name = normalize_name(name_raw)
            if not name:
                continue
            raw_text = next((value for key, value in fields.items() if key.startswith(RAW_HEADER_PREFIX) and value), "")

            # Structured extraction is driven by the profession's own column schema, never by
            # the "原始文本（复制用）" column (which may include the name/tags or lag behind edits).
            structured = OrderedDict((field["key"], fields.get(field["key"], "")) for field in (layout["fields"] if layout else []))
            tags = []
            if layout:
                for field in layout["fields"]:
                    if field["role"] == "tags" and structured.get(field["key"]):
                        tags.extend(split_tags(structured[field["key"]]))
            else:
                tags = split_tags(fields.get("特征", ""))
            # Remove accidental duplicates, preserve order.
            tags = list(dict.fromkeys(tags))

            if layout:
                effect_parts = []
                notes_parts = []
                for field in layout["fields"]:
                    value = structured.get(field["key"], "")
                    if not value:
                        continue
                    if field["role"] == "effect":
                        effect_parts.append(f"{field['label']}：\n{value}")
                    elif field["role"] == "notes":
                        notes_parts.append(value)
                body_effect = "\n\n".join(effect_parts)
                notes = "\n\n".join(notes_parts)
            else:
                notes = "\n\n".join(x for x in (
                    next((value for key, value in fields.items() if key.lower() in PS_HEADERS and value), ""),
                    "\n\n".join(fields[h] for h in RELATED_HEADERS if fields.get(h, "")),
                ) if x)
                body_effect = raw_text or "\n\n".join(
                    value for key, value in fields.items()
                    if key not in NAME_HEADERS and key != "ps" and not key.startswith(RAW_HEADER_PREFIX)
                    and not key.startswith(IGNORED_HEADER_PREFIXES) and key not in RELATED_HEADERS
                )

            # Stable content-derived identifier. Same name within a profession stays unique.
            seed = f"{code}\0{name_raw}"
            base_id = code + "-" + hashlib.sha1(seed.encode("utf-8")).hexdigest()[:10]
            seen_ids[base_id] = seen_ids.get(base_id, 0) + 1
            skill_id = base_id if seen_ids[base_id] == 1 else base_id + "-" + str(seen_ids[base_id])

            skills.append({
                "id": skill_id,
                "name": name,
                "nameRaw": name_raw,
                "profession": sheet_title,
                "professionCode": code,
                "tags": tags,
                "effect": body_effect,
                "notes": notes,
                "rawText": raw_text,
                "fields": fields,
                "source": {
                    "provider": "tencent-docs",
                    "fileId": SOURCE_FILE_ID,
                    "fileName": SOURCE_TITLE,
                    "sheetName": sheet_title,
                    "sheetId": SHEET_IDS.get(code, ""),
                    "row": row_number,
                },
            })
            count += 1
        profession_meta = {
            "order": order,
            "name": sheet_title,
            "code": code,
            "count": count,
        }
        if layout:
            profession_meta.update({
                "skillType": layout["skillType"],
                "summary": layout.get("summary", ""),
                "fields": layout["fields"],
            })
        else:
            profession_meta["skillType"] = ""
            profession_meta["fields"] = []
        professions.append(profession_meta)

    # Hash the actual content + layouts for change detection during sync.
    canonical = json.dumps({"professions": professions, "skills": skills}, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return {
        "schemaVersion": 1,
        "kind": "shixi-official-skills",
        "source": {
            "provider": "tencent-docs",
            "fileId": SOURCE_FILE_ID,
            "title": SOURCE_TITLE,
            "sheets": [name for name, _ in sheets],
        },
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "contentSha256": digest,
        "skillCount": len(skills),
        "professions": professions,
        "skills": skills,
    }


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python build_official_snapshot.py <skills.xlsx>")
    snapshot = build_snapshot(Path(sys.argv[1]))
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    json.dump(snapshot, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
