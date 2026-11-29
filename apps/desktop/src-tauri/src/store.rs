use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, ReplaceFileW, MOVEFILE_WRITE_THROUGH};
pub const MAX_BYTES: usize = 32 * 1024 * 1024;
pub type StoreResult<T> = Result<T, &'static str>;
pub struct Store {
    root: PathBuf,
}
fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}
pub fn revision(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}
impl Store {
    pub fn new(root: PathBuf) -> StoreResult<Self> {
        fs::create_dir_all(&root).map_err(|_| "IO_FAILED")?;
        Ok(Self { root })
    }
    pub fn instance_lock(&self) -> StoreResult<File> {
        self.lock("instance.lock")
    }
    fn lock(&self, name: &str) -> StoreResult<File> {
        OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .share_mode(0)
            .open(self.root.join(name))
            .map_err(|_| "BUSY")
    }
    fn read_file(&self, name: &str) -> StoreResult<Option<Vec<u8>>> {
        let bytes = self.read_raw(name)?;
        if bytes.as_ref().is_some_and(|b| b.len() < 80) {
            return Err("CORRUPT_STORE");
        }
        Ok(bytes)
    }
    fn read_raw(&self, name: &str) -> StoreResult<Option<Vec<u8>>> {
        let mut file = match File::open(self.root.join(name)) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("IO_FAILED"),
        };
        let size = file.metadata().map_err(|_| "IO_FAILED")?.len();
        if size > MAX_BYTES as u64 {
            return Err("CORRUPT_STORE");
        }
        let mut bytes = Vec::with_capacity(size as usize);
        (&mut file)
            .take(MAX_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "IO_FAILED")?;
        if bytes.len() > MAX_BYTES || bytes.len() != size as usize {
            return Err("CORRUPT_STORE");
        }
        Ok(Some(bytes))
    }
    pub fn read(&self, backup: bool) -> StoreResult<Option<Vec<u8>>> {
        let value = self.read_file(if backup { "backup" } else { "current" })?;
        if !backup && value.is_none() && self.root.join("backup").exists() {
            return Err("CORRUPT_STORE");
        }
        Ok(value)
    }
    pub fn commit(&self, expected: Option<&str>, bytes: &[u8]) -> StoreResult<String> {
        if !(80..=MAX_BYTES).contains(&bytes.len()) {
            return Err("LIMIT_EXCEEDED");
        }
        let _lock = self.lock("write.lock")?;
        let current = self.read(false)?;
        if current.as_ref().map(|data| revision(data)).as_deref() != expected {
            return Err("STALE_REVISION");
        }
        self.replace(bytes, current.is_some(), "backup")
    }
    pub fn recovery_token(&self) -> StoreResult<String> {
        Ok(self
            .read_raw("current")?
            .map_or("missing".to_string(), |bytes| revision(&bytes)))
    }
    pub fn recover(&self, token: &str, backup_revision: &str) -> StoreResult<String> {
        let _lock = self.lock("write.lock")?;
        if self.recovery_token()? != token {
            return Err("STALE_REVISION");
        }
        let backup = self.read(true)?.ok_or("CORRUPT_STORE")?;
        if revision(&backup) != backup_revision {
            return Err("STALE_REVISION");
        }
        self.replace(&backup, token != "missing", "recovery-displaced")
    }
    fn replace(&self, bytes: &[u8], current_exists: bool, old_name: &str) -> StoreResult<String> {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "IO_FAILED")?
            .as_nanos();
        let pending = self
            .root
            .join(format!("pending-{}-{unique}", std::process::id()));
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&pending)
            .map_err(|_| "IO_FAILED")?;
        if file.write_all(bytes).and_then(|_| file.sync_all()).is_err() {
            drop(file);
            let _ = fs::remove_file(&pending);
            return Err("IO_FAILED");
        }
        drop(file);
        let current_path = self.root.join("current");
        let backup_path = self.root.join(old_name);
        let result = unsafe {
            if current_exists {
                ReplaceFileW(
                    wide(&current_path).as_ptr(),
                    wide(&pending).as_ptr(),
                    wide(&backup_path).as_ptr(),
                    0,
                    std::ptr::null(),
                    std::ptr::null(),
                )
            } else {
                MoveFileExW(
                    wide(&pending).as_ptr(),
                    wide(&current_path).as_ptr(),
                    MOVEFILE_WRITE_THROUGH,
                )
            }
        };
        // A Windows replacement failure can leave useful recovery files. Do not delete them or claim success.
        if result == 0 {
            return Err("IO_FAILED");
        }
        Ok(revision(bytes))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn store() -> Store {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        Store::new(std::env::temp_dir().join(format!(
            "keyroam-store-test-{}-{unique}",
            std::process::id()
        )))
        .unwrap()
    }
    #[test]
    fn durable_read_cas_and_backup_rotation() {
        let store = store();
        let first = vec![11; 128];
        let second = vec![22; 128];
        let third = vec![33; 128];
        assert_eq!(store.read(false).unwrap(), None);
        let r1 = store.commit(None, &first).unwrap();
        let r2 = store.commit(Some(&r1), &second).unwrap();
        assert_eq!(store.commit(Some(&r1), &third), Err("STALE_REVISION"));
        assert_eq!(store.read(false).unwrap(), Some(second.clone()));
        assert_eq!(store.read(true).unwrap(), Some(first));
        store.commit(Some(&r2), &third).unwrap();
        assert_eq!(store.read(true).unwrap(), Some(second));
        assert_eq!(store.read(false).unwrap(), Some(third));
    }
    #[test]
    fn occupied_target_and_competing_instance_preserve_data() {
        let store = store();
        let first = vec![11; 128];
        let next = vec![22; 128];
        let revision = store.commit(None, &first).unwrap();
        let _held = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(store.root.join("current"))
            .unwrap();
        assert_eq!(store.commit(Some(&revision), &next), Err("IO_FAILED"));
        assert_eq!(store.read(false).unwrap(), Some(first));
        let _instance = store.instance_lock().unwrap();
        assert!(store.instance_lock().is_err());
    }
    #[test]
    fn missing_or_corrupt_current_is_not_silently_recovered() {
        let store = store();
        let first = vec![11; 128];
        let next = vec![22; 128];
        let revision = store.commit(None, &first).unwrap();
        store.commit(Some(&revision), &next).unwrap();
        fs::write(store.root.join("current"), b"partial").unwrap();
        assert_eq!(store.read(false), Err("CORRUPT_STORE"));
        assert_eq!(store.read(true).unwrap(), Some(first));
        fs::remove_file(store.root.join("current")).unwrap();
        assert_eq!(store.commit(None, &next), Err("CORRUPT_STORE"));
    }
    #[test]
    fn explicit_recovery_checks_both_versions_and_preserves_displaced_file() {
        let store = store();
        let first = vec![11; 128];
        let initial = store.commit(None, &first).unwrap();
        store.commit(Some(&initial), &vec![22; 128]).unwrap();
        let token = store.recovery_token().unwrap();
        fs::write(store.root.join("current"), b"damaged").unwrap();
        assert_eq!(store.recover(&token, &initial), Err("STALE_REVISION"));
        let token = store.recovery_token().unwrap();
        assert_eq!(store.recover(&token, "old-backup"), Err("STALE_REVISION"));
        store.recover(&token, &initial).unwrap();
        assert_eq!(store.read(false).unwrap(), Some(first.clone()));
        assert_eq!(store.read(true).unwrap(), Some(first));
        assert_eq!(
            fs::read(store.root.join("recovery-displaced")).unwrap(),
            b"damaged"
        );
    }
}
