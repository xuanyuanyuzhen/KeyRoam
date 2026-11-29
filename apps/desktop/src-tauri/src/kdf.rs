use argon2::{Algorithm, Argon2, Block, Params, Version};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use zeroize::Zeroizing;

static RUNNING: AtomicBool = AtomicBool::new(false);
static GENERATION: AtomicU64 = AtomicU64::new(0);
pub struct Derivation {
    generation: u64,
}
impl Drop for Derivation {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::SeqCst);
    }
}
pub fn cancel() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
}
pub fn begin() -> Result<Derivation, &'static str> {
    let generation = GENERATION.load(Ordering::SeqCst);
    if RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("BUSY");
    }
    Ok(Derivation { generation })
}
impl Derivation {
    pub fn derive(self, input: Zeroizing<Vec<u8>>) -> Result<Vec<u8>, &'static str> {
        if input.len() <= 16 || input.len() > 1040 || std::str::from_utf8(&input[16..]).is_err() {
            return Err("INVALID_FORMAT");
        }
        if self.generation != GENERATION.load(Ordering::SeqCst) {
            return Err("CANCELLED");
        }
        let params = Params::new(65536, 3, 1, Some(32)).map_err(|_| "IO_FAILED")?;
        let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
        let mut memory = Zeroizing::new(Vec::new());
        memory.try_reserve_exact(65536).map_err(|_| "IO_FAILED")?;
        memory.resize(65536, Block::default());
        let mut key = Zeroizing::new(vec![0; 32]);
        argon
            .hash_password_into_with_memory(
                &input[16..],
                &input[..16],
                &mut key,
                memory.as_mut_slice(),
            )
            .map_err(|_| "IO_FAILED")?;
        if self.generation != GENERATION.load(Ordering::SeqCst) {
            return Err("CANCELLED");
        }
        Ok(std::mem::take(&mut *key))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn independent_vector_and_cancelled_operation_never_publishes_key() {
        // Independent libargon2 fixture: tests/fixtures/v1.json. Preserve spaces and U+0301.
        let password = " KeyRoam 测试 e\u{0301} passphrase ";
        let input = || {
            let mut bytes: Vec<u8> = (0..16).collect();
            bytes.extend_from_slice(password.as_bytes());
            Zeroizing::new(bytes)
        };
        let job = begin().unwrap();
        assert!(matches!(begin(), Err("BUSY")));
        cancel();
        assert_eq!(job.derive(input()), Err("CANCELLED"));
        let key = begin().unwrap().derive(input()).unwrap();
        let hex: String = key.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(
            hex,
            "e15b46f17fcc70b6d9db0140e698f5cfd22acd913157c59a22015fdd95778874"
        );
        assert_eq!(
            begin().unwrap().derive(Zeroizing::new(vec![0; 16])),
            Err("INVALID_FORMAT")
        );
        assert_eq!(
            begin().unwrap().derive(Zeroizing::new(vec![0; 1041])),
            Err("INVALID_FORMAT")
        );
    }
}
