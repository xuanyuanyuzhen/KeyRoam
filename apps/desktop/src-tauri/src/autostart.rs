use std::{ffi::OsStr, os::windows::ffi::OsStrExt, ptr};
use windows_sys::Win32::System::Registry::*;

const RUN: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const NAME: &str = "KeyRoam";
fn wide(value: &OsStr) -> Vec<u16> {
    value.encode_wide().chain(Some(0)).collect()
}
fn command() -> Result<String, &'static str> {
    let path = std::env::current_exe().map_err(|_| "IO_FAILED")?;
    let path = path.to_str().ok_or("IO_FAILED")?;
    let command = format!("\"{path}\" --bookmark");
    if command.encode_utf16().count() > 260 {
        return Err("LIMIT_EXCEEDED");
    }
    Ok(command)
}
fn read_at(subkey: &str) -> Result<Option<String>, &'static str> {
    let subkey = wide(OsStr::new(subkey));
    let name = wide(OsStr::new(NAME));
    let mut size = 0;
    let result = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            ptr::null_mut(),
            ptr::null_mut(),
            &mut size,
        )
    };
    if result == 2 {
        return Ok(None);
    }
    if result != 0 || size > 32768 {
        return Err("IO_FAILED");
    }
    let mut value = vec![0u16; size as usize / 2];
    let result = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            ptr::null_mut(),
            value.as_mut_ptr().cast(),
            &mut size,
        )
    };
    if result != 0 {
        return Err("IO_FAILED");
    }
    while value.last() == Some(&0) {
        value.pop();
    }
    String::from_utf16(&value)
        .map(Some)
        .map_err(|_| "IO_FAILED")
}
fn write_at(subkey: &str, enabled: bool, expected: &str) -> Result<(), &'static str> {
    // Disabling this copy must not remove another installation's startup entry.
    if !enabled && read_at(subkey)?.as_deref() != Some(expected) {
        return Ok(());
    }
    let subkey = wide(OsStr::new(subkey));
    let name = wide(OsStr::new(NAME));
    let mut key = ptr::null_mut();
    let result = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            ptr::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_SET_VALUE,
            ptr::null(),
            &mut key,
            ptr::null_mut(),
        )
    };
    if result != 0 {
        return Err("IO_FAILED");
    }
    let result = if enabled {
        let value = wide(OsStr::new(expected));
        unsafe {
            RegSetValueExW(
                key,
                name.as_ptr(),
                0,
                REG_SZ,
                value.as_ptr().cast(),
                (value.len() * 2) as u32,
            )
        }
    } else {
        unsafe { RegDeleteValueW(key, name.as_ptr()) }
    };
    unsafe {
        RegCloseKey(key);
    }
    if result == 0 || (!enabled && result == 2) {
        Ok(())
    } else {
        Err("IO_FAILED")
    }
}
pub fn enabled() -> Result<bool, &'static str> {
    Ok(read_at(RUN)?.as_deref() == Some(command()?.as_str()))
}
pub fn set(enabled: bool) -> Result<(), &'static str> {
    write_at(RUN, enabled, &command()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn registry_roundtrip_does_not_delete_other_installations() {
        // Not an actual Run key: this test never enables login startup.
        let key = format!("Software\\KeyRoam-Test-{}", std::process::id());
        let fake = "\"E:\\Synthetic folder\\KeyRoam.exe\" --bookmark";
        assert_eq!(read_at(&key).unwrap(), None);
        write_at(&key, true, fake).unwrap();
        assert_eq!(read_at(&key).unwrap().as_deref(), Some(fake));
        write_at(&key, false, "different installation").unwrap();
        assert_eq!(read_at(&key).unwrap().as_deref(), Some(fake));
        write_at(&key, false, fake).unwrap();
        assert_eq!(read_at(&key).unwrap(), None);
        let key = wide(OsStr::new(&key));
        assert_eq!(unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, key.as_ptr()) }, 0);
    }
}
