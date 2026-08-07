PRAGMA foreign_keys = ON;

CREATE TABLE registry_state (
  singleton_id INTEGER PRIMARY KEY NOT NULL CHECK (singleton_id = 1),
  registry_version TEXT NOT NULL CHECK (length(registry_version) > 0),
  generated_on TEXT NOT NULL CHECK (generated_on GLOB '????-??-??'),
  employer_count INTEGER NOT NULL CHECK (employer_count >= 0)
);

CREATE TABLE registry_employers (
  company_id TEXT PRIMARY KEY NOT NULL CHECK (length(company_id) > 0),
  registry_version TEXT NOT NULL CHECK (length(registry_version) > 0),
  sequence INTEGER NOT NULL UNIQUE CHECK (sequence >= 1),
  company_name TEXT NOT NULL CHECK (length(company_name) > 0),
  company_domain TEXT NOT NULL CHECK (length(company_domain) > 0),
  evidence_domains_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence_domains_json)),
  logo_json TEXT CHECK (logo_json IS NULL OR json_valid(logo_json)),
  anchor_kind TEXT NOT NULL CHECK (anchor_kind IN ('exact', 'borough-centroid', 'city-centroid')),
  anchor_confidence TEXT NOT NULL CHECK (anchor_confidence IN ('verified', 'corroborated', 'likely', 'borough', 'city')),
  anchor_label TEXT NOT NULL CHECK (length(anchor_label) > 0),
  anchor_address TEXT,
  anchor_borough TEXT CHECK (anchor_borough IS NULL OR anchor_borough IN ('manhattan', 'brooklyn', 'queens', 'bronx', 'staten-island')),
  anchor_latitude REAL NOT NULL CHECK (anchor_latitude BETWEEN 40.49 AND 40.93),
  anchor_longitude REAL NOT NULL CHECK (anchor_longitude BETWEEN -74.27 AND -73.68),
  anchor_evidence_json TEXT NOT NULL CHECK (json_valid(anchor_evidence_json)),
  anchor_reviewed_at TEXT NOT NULL CHECK (anchor_reviewed_at GLOB '????-??-??'),
  provider TEXT NOT NULL CHECK (provider IN ('greenhouse', 'ashby', 'lever')),
  board_id TEXT NOT NULL CHECK (length(board_id) > 0),
  board_source_url TEXT NOT NULL CHECK (substr(board_source_url, 1, 8) = 'https://'),
  board_verified_at TEXT NOT NULL CHECK (board_verified_at GLOB '????-??-??'),
  representative_role_json TEXT NOT NULL CHECK (json_valid(representative_role_json)),
  location_overrides_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(location_overrides_json)),
  role_overrides_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(role_overrides_json)),
  CHECK (
    (anchor_kind = 'exact' AND anchor_confidence IN ('verified', 'corroborated', 'likely') AND anchor_address IS NOT NULL AND anchor_borough IS NOT NULL) OR
    (anchor_kind = 'borough-centroid' AND anchor_confidence = 'borough' AND anchor_address IS NULL AND anchor_borough IS NOT NULL) OR
    (anchor_kind = 'city-centroid' AND anchor_confidence = 'city' AND anchor_address IS NULL AND anchor_borough IS NULL)
  )
);

CREATE INDEX registry_employers_refresh_order
  ON registry_employers (sequence, company_id);
