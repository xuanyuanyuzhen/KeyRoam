use std::{
    env,
    fs::{self, File, OpenOptions},
    io::{self, Write},
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt},
    path::Path,
    thread,
    time::Duration,
};
use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, ReplaceFileW, MOVEFILE_WRITE_THROUGH};

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}
fn crash(requested: &str, here: &str) {
    if requested == here {
        std::process::exit(86);
    }
}
fn lock(root: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(0)
        .open(root.join("vault.lock"))
}
fn commit(root: &Path, expected: &[u8], next: &[u8], stage: &str) -> io::Result<()> {
    let _lock = lock(root)?;
    let current = root.join("current");
    let backup = root.join("backup");
    let temp = root.join("pending");
    let actual = match fs::read(&current) {
        Ok(v) => v,
        Err(e) if e.kind() == io::ErrorKind::NotFound => vec![],
        Err(e) => return Err(e),
    };
    if actual != expected {
        return Err(io::Error::other("STALE_REVISION"));
    }
    crash(stage, "before-temp");
    let mut out = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)?;
    out.write_all(&next[..next.len() / 2])?;
    crash(stage, "partial-temp");
    out.write_all(&next[next.len() / 2..])?;
    crash(stage, "written");
    out.sync_all()?;
    crash(stage, "flushed");
    drop(out);
    crash(stage, "before-replace");
    let result = unsafe {
        if current.exists() {
            ReplaceFileW(
                wide(&current).as_ptr(),
                wide(&temp).as_ptr(),
                wide(&backup).as_ptr(),
                0,
                std::ptr::null(),
                std::ptr::null(),
            )
        } else {
            MoveFileExW(
                wide(&temp).as_ptr(),
                wide(&current).as_ptr(),
                MOVEFILE_WRITE_THROUGH,
            )
        }
    };
    if result == 0 {
        return Err(io::Error::last_os_error());
    }
    crash(stage, "after-replace");
    // ReplaceFile consumes the pending file. Never delete an unverified recovery copy.
    if temp.exists() {
        return Err(io::Error::other("UNEXPECTED_PENDING"));
    }
    crash(stage, "after-cleanup");
    Ok(())
}
fn run() -> io::Result<()> {
    let args: Vec<_> = env::args().collect();
    let root = Path::new(args.get(2).expect("probe directory required"));
    fs::create_dir_all(root)?;
    match args[1].as_str() {
        "init" => commit(root, &[], b"OLD-COMPLETE-SYNTHETIC-SNAPSHOT", "none"),
        "commit" => commit(
            root,
            b"OLD-COMPLETE-SYNTHETIC-SNAPSHOT",
            b"NEW-COMPLETE-SYNTHETIC-SNAPSHOT",
            args.get(3).map(String::as_str).unwrap_or("none"),
        ),
        "commit-again" => commit(
            root,
            b"NEW-COMPLETE-SYNTHETIC-SNAPSHOT",
            b"THIRD-COMPLETE-SYNTHETIC-SNAPSHOT",
            "none",
        ),
        "hold-lock" | "hold-current" => {
            let _held = if args[1] == "hold-lock" {
                lock(root)?
            } else {
                OpenOptions::new()
                    .read(true)
                    .share_mode(1)
                    .open(root.join("current"))?
            };
            fs::write(root.join("held"), b"ready")?;
            thread::sleep(Duration::from_secs(20));
            Ok(())
        }
        _ => Err(io::Error::other("UNKNOWN_PROBE_COMMAND")),
    }
}
fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}
