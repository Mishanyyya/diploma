use anyhow::{Result, bail};

#[cfg(windows)]
mod platform {
    use std::{
        mem::zeroed,
        ptr::{null, null_mut},
    };

    use anyhow::{Result, ensure};
    use windows_sys::Win32::Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree,
        CredReadW, CredWriteW,
    };

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain([0]).collect()
    }

    unsafe fn name(pointer: *const u16) -> String {
        if pointer.is_null() {
            return String::new();
        }
        let mut size = 0;
        while unsafe { *pointer.add(size) } != 0 {
            size += 1;
        }
        String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(pointer, size) })
    }

    fn read(target: &str, account: &str) -> Option<String> {
        let mut pointer = null_mut();
        let target = wide(target);
        if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut pointer) } == 0
            || pointer.is_null()
        {
            return None;
        }
        let record = unsafe { &*pointer };
        let result =
            if unsafe { name(record.UserName) } == account && !record.CredentialBlob.is_null() {
                let bytes = unsafe {
                    std::slice::from_raw_parts(
                        record.CredentialBlob,
                        record.CredentialBlobSize as usize,
                    )
                };
                if let Some(bytes) = bytes.strip_prefix(b"MP\x01") {
                    std::str::from_utf8(bytes).ok().map(str::to_owned)
                } else if bytes.len() % 2 == 0 {
                    let units: Vec<_> = bytes
                        .chunks_exact(2)
                        .map(|value| u16::from_le_bytes([value[0], value[1]]))
                        .collect();
                    String::from_utf16(&units)
                        .ok()
                        .map(|value| value.trim_end_matches('\0').to_owned())
                } else {
                    std::str::from_utf8(bytes).ok().map(str::to_owned)
                }
            } else {
                None
            };
        unsafe {
            CredFree(pointer.cast());
        }
        result
    }

    pub fn get(service: &str, account: &str) -> Option<String> {
        read(&format!("{account}@{service}"), account).or_else(|| read(service, account))
    }

    pub fn remove(service: &str, account: &str) -> Result<()> {
        use windows_sys::Win32::Foundation::{ERROR_NOT_FOUND, GetLastError};
        let compound = format!("{account}@{service}");
        let legacy = read(service, account).is_some();
        for target in [Some(compound.as_str()), legacy.then_some(service)]
            .into_iter()
            .flatten()
        {
            if unsafe { CredDeleteW(wide(target).as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 {
                ensure!(
                    unsafe { GetLastError() } == ERROR_NOT_FOUND,
                    "Не удалось удалить доступ из хранилища Windows."
                );
            }
        }
        Ok(())
    }

    pub fn set(service: &str, account: &str, value: &str) -> Result<()> {
        let mut target = wide(&format!("{account}@{service}"));
        let mut user = wide(account);
        let mut secret = b"MP\x01".to_vec();
        secret.extend_from_slice(value.as_bytes());
        ensure!(
            !secret.is_empty() && secret.len() <= 2560,
            "Пароль или токен превышает лимит хранилища Windows."
        );
        let mut credential: CREDENTIALW = unsafe { zeroed() };
        credential.Type = CRED_TYPE_GENERIC;
        credential.TargetName = target.as_mut_ptr();
        credential.UserName = user.as_mut_ptr();
        credential.CredentialBlob = secret.as_mut_ptr();
        credential.CredentialBlobSize = secret.len() as u32;
        credential.Persist = CRED_PERSIST_LOCAL_MACHINE;
        credential.Attributes =
            null::<windows_sys::Win32::Security::Credentials::CREDENTIAL_ATTRIBUTEW>().cast_mut();
        let written = unsafe { CredWriteW(&credential, 0) };
        secret.fill(0);
        ensure!(
            written != 0,
            "Не удалось записать пароль в хранилище Windows."
        );
        Ok(())
    }
}

pub fn get(service: &str, account: &str) -> Result<String> {
    #[cfg(windows)]
    if let Some(value) = platform::get(service, account) {
        return Ok(value);
    }
    let _ = (service, account);
    bail!("Подключите ящик заново: пароль отсутствует в системном хранилище.")
}

pub fn set(service: &str, account: &str, value: &str) -> Result<()> {
    #[cfg(windows)]
    return platform::set(service, account, value);
    #[cfg(not(windows))]
    {
        let _ = (service, account, value);
        bail!("Системное хранилище для этой сборки доступно в Windows.")
    }
}

pub fn remove(service: &str, account: &str) -> Result<()> {
    #[cfg(windows)]
    return platform::remove(service, account);
    #[cfg(not(windows))]
    {
        let _ = (service, account);
        Ok(())
    }
}
