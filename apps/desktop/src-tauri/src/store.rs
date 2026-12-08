//! 로컬 SQLite 저장소. 비밀 값(식별키, Bridge 키, 릴레이 토큰)은 여기 두지 않고 OS 키체인에 둔다.

use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use ocu_link::Phone;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

/// 버전 n의 스키마를 n+1로 올리는 문장들. 이미 나간 항목은 고치지 않고 뒤에 추가만 한다.
const MIGRATIONS: &[&str] = &["
    CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE phones (id TEXT PRIMARY KEY, name TEXT NOT NULL, pubkey TEXT NOT NULL, paired_at INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE apps (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('app', 'url')),
        target TEXT NOT NULL,
        position INTEGER NOT NULL
    ) WITHOUT ROWID;
"];

#[derive(Debug, Clone, Serialize)]
pub struct AppEntry {
    pub id: String,
    pub name: String,
    pub kind: String,
    /// 실행 경로·주소. 이 컴퓨터 밖으로 보내지 않는다.
    pub target: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneEntry {
    pub id: String,
    pub name: String,
    pub paired_at: i64,
}

pub struct Store(Mutex<Connection>);

type Result<T> = std::result::Result<T, String>;

fn text(err: rusqlite::Error) -> String {
    err.to_string()
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        Self::prepare(Connection::open(path).map_err(text)?)
    }

    pub fn in_memory() -> Result<Self> {
        Self::prepare(Connection::open_in_memory().map_err(text)?)
    }

    fn prepare(mut db: Connection) -> Result<Self> {
        let version: usize = db.query_row("PRAGMA user_version", [], |row| row.get(0)).map_err(text)?;
        if version > MIGRATIONS.len() {
            // 더 새 버전의 앱이 쓴 데이터. 건드리면 망가질 수 있으니 열지 않는다.
            return Err("newer_version".into());
        }
        for (index, sql) in MIGRATIONS.iter().enumerate().skip(version) {
            let tx = db.transaction().map_err(text)?;
            tx.execute_batch(sql).map_err(text)?;
            tx.pragma_update(None, "user_version", (index + 1) as i64).map_err(text)?;
            tx.commit().map_err(text)?;
        }
        Ok(Self(Mutex::new(db)))
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn kv_get(&self, key: &str) -> Result<Option<String>> {
        self.db().query_row("SELECT value FROM kv WHERE key = ?1", [key], |row| row.get(0)).optional().map_err(text)
    }

    pub fn kv_set(&self, key: &str, value: &str) -> Result<()> {
        self.db()
            .execute("INSERT INTO kv (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [key, value])
            .map(drop)
            .map_err(text)
    }

    pub fn kv_delete(&self, key: &str) -> Result<()> {
        self.db().execute("DELETE FROM kv WHERE key = ?1", [key]).map(drop).map_err(text)
    }

    pub fn phones(&self) -> Result<Vec<PhoneEntry>> {
        let db = self.db();
        let mut query = db.prepare("SELECT id, name, paired_at FROM phones ORDER BY paired_at").map_err(text)?;
        let rows = query.query_map([], |row| Ok(PhoneEntry { id: row.get(0)?, name: row.get(1)?, paired_at: row.get(2)? })).map_err(text)?;
        rows.collect::<rusqlite::Result<_>>().map_err(text)
    }

    pub fn phone_pubkey(&self, id: &str) -> Option<String> {
        // 읽기 실패는 "모르는 폰"으로 다뤄 연결을 거부한다(안전한 쪽).
        self.db().query_row("SELECT pubkey FROM phones WHERE id = ?1", [id], |row| row.get(0)).optional().ok().flatten()
    }

    pub fn phone_put(&self, phone: &Phone, now_ms: i64) -> Result<()> {
        self.db()
            .execute(
                "INSERT INTO phones (id, name, pubkey, paired_at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (id) DO UPDATE SET name = excluded.name, pubkey = excluded.pubkey, paired_at = excluded.paired_at",
                params![phone.id, phone.name, phone.pubkey, now_ms],
            )
            .map(drop)
            .map_err(text)
    }

    pub fn phone_remove(&self, id: &str) -> Result<()> {
        self.db().execute("DELETE FROM phones WHERE id = ?1", [id]).map(drop).map_err(text)
    }

    pub fn apps(&self) -> Result<Vec<AppEntry>> {
        let db = self.db();
        let mut query = db.prepare("SELECT id, name, kind, target FROM apps ORDER BY position").map_err(text)?;
        let rows = query.query_map([], |row| Ok(AppEntry { id: row.get(0)?, name: row.get(1)?, kind: row.get(2)?, target: row.get(3)? })).map_err(text)?;
        rows.collect::<rusqlite::Result<_>>().map_err(text)
    }

    pub fn app(&self, id: &str) -> Result<Option<AppEntry>> {
        Ok(self.apps()?.into_iter().find(|app| app.id == id))
    }

    pub fn app_put(&self, app: &AppEntry) -> Result<()> {
        self.db()
            .execute(
                "INSERT INTO apps (id, name, kind, target, position) VALUES (?1, ?2, ?3, ?4, (SELECT COALESCE(MAX(position), 0) + 1 FROM apps))",
                params![app.id, app.name, app.kind, app.target],
            )
            .map(drop)
            .map_err(text)
    }

    pub fn app_remove(&self, id: &str) -> Result<()> {
        self.db().execute("DELETE FROM apps WHERE id = ?1", [id]).map(drop).map_err(text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_survives_reopen_and_newer_schema_is_left_untouched() {
        let dir = std::env::temp_dir().join(format!("ocu-store-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test.db");
        {
            let store = Store::open(&path).unwrap();
            store.kv_set("snapshot", "{\"a\":1}").unwrap();
            store.kv_set("snapshot", "{\"a\":2}").unwrap();
            store.phone_put(&Phone { id: "p1".into(), name: "내 폰".into(), pubkey: "ab".repeat(32) }, 10).unwrap();
            store.app_put(&AppEntry { id: "steam".into(), name: "Steam".into(), kind: "app".into(), target: "/Applications/Steam.app".into() }).unwrap();
            assert!(store.app_put(&AppEntry { id: "x".into(), name: "x".into(), kind: "shell".into(), target: "rm -rf".into() }).is_err());
        }
        {
            let store = Store::open(&path).unwrap();
            assert_eq!(store.kv_get("snapshot").unwrap().as_deref(), Some("{\"a\":2}"));
            assert_eq!(store.phone_pubkey("p1"), Some("ab".repeat(32)));
            assert_eq!(store.phone_pubkey("p2"), None);
            assert_eq!(store.apps().unwrap().len(), 1);
            store.phone_remove("p1").unwrap();
            assert!(store.phones().unwrap().is_empty());
        }
        Connection::open(&path).unwrap().pragma_update(None, "user_version", 99).unwrap();
        assert_eq!(Store::open(&path).err().as_deref(), Some("newer_version"));
        let untouched: String = Connection::open(&path).unwrap().query_row("SELECT value FROM kv WHERE key = 'snapshot'", [], |r| r.get(0)).unwrap();
        assert_eq!(untouched, "{\"a\":2}");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
