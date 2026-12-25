//! Each agent owns a Windows job. Closing its last handle ends the entire process tree.
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
};
use windows_sys::Win32::{
    Foundation::*,
    System::{JobObjects::*, Threading::*},
};
static JOBS: LazyLock<Mutex<HashMap<i32, usize>>> = LazyLock::new(Default::default);
pub fn begun(pid: i32) -> std::io::Result<()> {
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let p = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid as u32);
        let ok = !p.is_null()
            && SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                (&raw const info).cast(),
                size_of_val(&info) as u32,
            ) != 0
            && AssignProcessToJobObject(job, p) != 0;
        let err = std::io::Error::last_os_error();
        if !p.is_null() {
            CloseHandle(p);
        }
        if !ok {
            CloseHandle(job);
            return Err(err);
        }
        JOBS.lock().unwrap().insert(pid, job as usize);
    }
    Ok(())
}
pub fn over(pid: i32) {
    if let Some(h) = JOBS.lock().unwrap().remove(&pid) {
        unsafe {
            CloseHandle(h as HANDLE);
        }
    }
}
pub fn alive(pid: u32) -> bool {
    unsafe {
        let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if p.is_null() {
            return false;
        }
        let mut code = 0;
        let running = GetExitCodeProcess(p, &mut code) != 0 && code == STILL_ACTIVE as u32;
        CloseHandle(p);
        running
    }
}
