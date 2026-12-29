-- 《时隙卡册》云端服务 D1 / SQLite 结构
-- 执行：wrangler d1 execute shixi-codex-cloud --remote --file=cloud/schema.sql

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  nickname TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  disabled INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS official_skills (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_raw TEXT DEFAULT '',
  profession TEXT NOT NULL,
  profession_code TEXT NOT NULL,
  tags_json TEXT DEFAULT '[]',
  effect TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  raw_text TEXT DEFAULT '',
  fields_json TEXT DEFAULT '{}',
  source_json TEXT DEFAULT '{}',
  sort_order INTEGER DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS official_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_raw TEXT DEFAULT '',
  sheet_name TEXT DEFAULT '',
  sheet_code TEXT DEFAULT '',
  kind TEXT DEFAULT '',
  kind_label TEXT DEFAULT '',
  quality TEXT DEFAULT '',
  type TEXT DEFAULT '',
  summary TEXT DEFAULT '',
  effect TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  raw_text TEXT DEFAULT '',
  price_json TEXT DEFAULT 'null',
  fields_json TEXT DEFAULT '{}',
  source_json TEXT DEFAULT '{}',
  sort_order INTEGER DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_meta (
  kind TEXT PRIMARY KEY,
  version_hash TEXT NOT NULL,
  item_count INTEGER DEFAULT 0,
  meta_json TEXT DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workshop_items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  author_name TEXT NOT NULL,
  profession_code TEXT DEFAULT '',
  tags_json TEXT DEFAULT '[]',
  summary TEXT DEFAULT '',
  payload_json TEXT NOT NULL,
  downloads INTEGER DEFAULT 0,
  status TEXT DEFAULT 'published',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shared_cards (
  code TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  name TEXT NOT NULL,
  profession TEXT DEFAULT '',
  level INTEGER DEFAULT 1,
  summary_json TEXT DEFAULT '{}',
  card_json TEXT NOT NULL,
  avatar_data_url TEXT DEFAULT '',
  gallery_json TEXT DEFAULT '[]',
  views INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workshop_kind_status_updated
  ON workshop_items(kind, status, updated_at);

CREATE INDEX IF NOT EXISTS idx_workshop_user
  ON workshop_items(user_id);

CREATE INDEX IF NOT EXISTS idx_shared_cards_user_updated
  ON shared_cards(user_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_official_skills_profession_order
  ON official_skills(profession_code, sort_order);

CREATE INDEX IF NOT EXISTS idx_official_items_kind_order
  ON official_items(kind, sort_order);

CREATE TABLE IF NOT EXISTS parties (
  code TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  creator_name TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  gm_name TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS party_members (
  party_code TEXT NOT NULL,
  card_code TEXT NOT NULL,
  added_by TEXT NOT NULL,
  role_note TEXT DEFAULT '',
  sort_order INTEGER DEFAULT 0,
  added_at TEXT NOT NULL,
  PRIMARY KEY (party_code, card_code)
);

CREATE INDEX IF NOT EXISTS idx_parties_user_updated ON parties(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_party_members_card ON party_members(card_code);
