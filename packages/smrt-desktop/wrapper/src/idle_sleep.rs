//! OS idle-sleep inhibition for the companion's running jobs.
//!
//! Every platform blocks only the *automatic* sleep after inactivity. The
//! display may still turn off, and closing the lid, choosing Sleep or running
//! out of battery still sleeps the computer. The guard returned by
//! [`acquire`] ends the inhibition when it is dropped; if this process dies
//! first, the OS ends it (macOS power assertions, Windows handles and D-Bus
//! connections all belong to the process).

use std::fmt;

/// Ends the inhibition when dropped.
pub type InhibitionGuard = Box<dyn Send>;

/// Why the OS inhibitor could not be taken. The text is fixed or an OS status
/// number, never a path or user data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InhibitError {
    /// This system offers no inhibitor.
    Unsupported(String),
    /// The inhibitor exists and refused.
    Failed(String),
}

impl InhibitError {
    /// Stable code sent to the sidecar.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Unsupported(_) => "unsupported",
            Self::Failed(_) => "failed",
        }
    }
}

impl fmt::Display for InhibitError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unsupported(why) | Self::Failed(why) => f.write_str(why),
        }
    }
}

/// Block automatic system sleep until the guard is dropped. `product` names
/// the app in the OS's own list of inhibitors.
pub fn acquire(product: &str) -> Result<InhibitionGuard, InhibitError> {
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        platform::acquire(product, "A job is running")
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        let _ = product;
        Err(InhibitError::Unsupported(
            "this platform has no idle-sleep inhibitor".into(),
        ))
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::ffi::c_void;

    use objc2_foundation::NSString;

    use super::{InhibitError, InhibitionGuard};

    const LEVEL_ON: u32 = 255;

    #[link(name = "IOKit", kind = "framework")]
    extern "C" {
        fn IOPMAssertionCreateWithName(
            assertion_type: *const c_void,
            level: u32,
            name: *const c_void,
            id: *mut u32,
        ) -> i32;
        fn IOPMAssertionRelease(id: u32) -> i32;
    }

    struct Assertion(u32);

    impl Drop for Assertion {
        fn drop(&mut self) {
            // SAFETY: the id came from a successful create and is released once.
            unsafe { IOPMAssertionRelease(self.0) };
        }
    }

    pub(super) fn acquire(product: &str, reason: &str) -> Result<InhibitionGuard, InhibitError> {
        // System sleep only: PreventUserIdleDisplaySleep would hold the screen.
        let kind = NSString::from_str("PreventUserIdleSystemSleep");
        let name = NSString::from_str(&format!("{product}: {reason}"));
        let mut id = 0u32;
        // SAFETY: NSString is toll-free bridged to CFString, both strings
        // outlive the call, and `id` is a valid out-pointer.
        let status = unsafe {
            IOPMAssertionCreateWithName(
                (&*kind as *const NSString).cast(),
                LEVEL_ON,
                (&*name as *const NSString).cast(),
                &mut id,
            )
        };
        if status != 0 {
            return Err(InhibitError::Failed(format!(
                "macOS refused the power assertion (0x{status:08x})"
            )));
        }
        Ok(Box::new(Assertion(id)))
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::Power::{
        PowerClearRequest, PowerCreateRequest, PowerRequestSystemRequired, PowerSetRequest,
    };
    use windows::Win32::System::Threading::{
        POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0,
    };

    use super::{InhibitError, InhibitionGuard};

    /// `POWER_REQUEST_CONTEXT_VERSION` in winnt.h.
    const CONTEXT_VERSION: u32 = 0;

    struct Request(HANDLE);

    // SAFETY: a power request handle is process-wide, not tied to a thread.
    unsafe impl Send for Request {}

    impl Drop for Request {
        fn drop(&mut self) {
            // SAFETY: the handle is owned by this value and closed once.
            // Clearing a request that was never set only returns an error.
            unsafe {
                let _ = PowerClearRequest(self.0, PowerRequestSystemRequired);
                let _ = CloseHandle(self.0);
            }
        }
    }

    pub(super) fn acquire(product: &str, reason: &str) -> Result<InhibitionGuard, InhibitError> {
        let failed = |error: windows::core::Error| {
            InhibitError::Failed(format!(
                "Windows refused the power request (0x{:08x})",
                error.code().0
            ))
        };
        let mut text: Vec<u16> = format!("{product}: {reason}")
            .encode_utf16()
            .chain([0])
            .collect();
        let context = REASON_CONTEXT {
            Version: CONTEXT_VERSION,
            Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
            Reason: REASON_CONTEXT_0 {
                SimpleReasonString: PWSTR(text.as_mut_ptr()),
            },
        };
        // SAFETY: `context` and its string outlive the call, which copies them.
        let request = Request(unsafe { PowerCreateRequest(&context) }.map_err(failed)?);
        // SystemRequired only: DisplayRequired would hold the screen.
        // SAFETY: the handle is a live power request.
        unsafe { PowerSetRequest(request.0, PowerRequestSystemRequired) }.map_err(failed)?;
        Ok(Box::new(request))
    }
}

/// Linux has no single authority. A desktop session's own power manager
/// decides when to suspend and logind lets the same user's request through, so
/// the session's inhibitor is required where a session has one. logind covers
/// systems whose automatic suspend is logind's `IdleAction`.
#[cfg(target_os = "linux")]
mod platform {
    use std::time::Duration;

    use zbus::blocking::{connection, Connection};
    use zbus::zvariant::OwnedFd;

    use super::{InhibitError, InhibitionGuard};

    const CALL_TIMEOUT: Duration = Duration::from_secs(3);
    /// `GSM_INHIBITOR_FLAG_SUSPEND`; 8 would be session idle (screen off, lock).
    const GNOME_INHIBIT_SUSPEND: u32 = 4;

    /// Held for its lifetime. The session managers drop an inhibitor when its
    /// D-Bus connection closes; logind when the descriptor closes.
    struct Inhibition {
        _session: Option<Connection>,
        _login: Option<OwnedFd>,
    }

    /// Whether a service is running on this bus.
    fn owned(bus: &Connection, name: &str) -> zbus::Result<bool> {
        bus.call_method(
            Some("org.freedesktop.DBus"),
            "/org/freedesktop/DBus",
            Some("org.freedesktop.DBus"),
            "NameHasOwner",
            &(name,),
        )?
        .body()
        .deserialize()
    }

    /// `Ok(None)` when no session power manager exists.
    fn session(product: &str, reason: &str) -> Result<Option<Connection>, String> {
        let Ok(bus) = connection::Builder::session()
            .map(|builder| builder.method_timeout(CALL_TIMEOUT))
            .and_then(connection::Builder::build)
        else {
            return Ok(None);
        };
        let has = |name: &str| owned(&bus, name).map_err(|_| format!("could not look up {name}"));
        // GNOME, Cinnamon and MATE; then KDE Plasma and Xfce.
        if has("org.gnome.SessionManager")? {
            bus.call_method(
                Some("org.gnome.SessionManager"),
                "/org/gnome/SessionManager",
                Some("org.gnome.SessionManager"),
                "Inhibit",
                &(product, 0u32, reason, GNOME_INHIBIT_SUSPEND),
            )
            .map_err(|_| "org.gnome.SessionManager refused the inhibitor".to_owned())?;
        } else if has("org.freedesktop.PowerManagement")? {
            bus.call_method(
                Some("org.freedesktop.PowerManagement"),
                "/org/freedesktop/PowerManagement/Inhibit",
                Some("org.freedesktop.PowerManagement.Inhibit"),
                "Inhibit",
                &(product, reason),
            )
            .map_err(|_| "org.freedesktop.PowerManagement refused the inhibitor".to_owned())?;
        } else {
            return Ok(None);
        }
        Ok(Some(bus))
    }

    fn login(product: &str, reason: &str) -> zbus::Result<OwnedFd> {
        connection::Builder::system()?
            .method_timeout(CALL_TIMEOUT)
            .build()?
            .call_method(
                Some("org.freedesktop.login1"),
                "/org/freedesktop/login1",
                Some("org.freedesktop.login1.Manager"),
                "Inhibit",
                &("idle", product, reason, "block"),
            )?
            .body()
            .deserialize()
    }

    pub(super) fn acquire(product: &str, reason: &str) -> Result<InhibitionGuard, InhibitError> {
        let session = session(product, reason).map_err(InhibitError::Failed)?;
        let login = login(product, reason).ok();
        if session.is_none() && login.is_none() {
            return Err(InhibitError::Unsupported(
                "neither a desktop session power manager nor systemd-logind is available".into(),
            ));
        }
        Ok(Box::new(Inhibition {
            _session: session,
            _login: login,
        }))
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use std::process::Command;

    /// The OS's own list, read back: the assertion exists only while held and
    /// never holds the display.
    #[test]
    fn the_macos_assertion_blocks_system_sleep_only_while_held() {
        let name = format!("smrt-idle-test-{}", std::process::id());
        let listed = || {
            let output = Command::new("/usr/bin/pmset")
                .args(["-g", "assertions"])
                .output()
                .unwrap();
            String::from_utf8_lossy(&output.stdout)
                .lines()
                .filter(|line| line.contains(&name))
                .map(str::to_owned)
                .collect::<Vec<_>>()
        };
        assert!(listed().is_empty());
        let guard = super::acquire(&name).unwrap();
        let held = listed();
        assert_eq!(held.len(), 1, "{held:?}");
        assert!(held[0].contains("PreventUserIdleSystemSleep"), "{held:?}");
        drop(guard);
        assert!(listed().is_empty());
    }
}
