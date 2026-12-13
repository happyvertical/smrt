//! AppKit settings and notification subscriptions, all installed on the main thread.
use super::NativeSnapshot;
use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2_app_kit::{
    NSColor, NSColorSpace, NSSystemColorsDidChangeNotification, NSWorkspace,
    NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification,
};
use objc2_foundation::{NSNotificationCenter, NSObjectProtocol};
use std::cell::RefCell;
use tauri::AppHandle;

type Observer = (
    Retained<NSNotificationCenter>,
    Retained<ProtocolObject<dyn NSObjectProtocol>>,
);
thread_local! { static OBSERVERS: RefCell<Vec<Observer>> = const { RefCell::new(Vec::new()) }; }

pub(super) fn snapshot() -> NativeSnapshot {
    let workspace = NSWorkspace::sharedWorkspace();
    let version = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
    // controlAccentColor was introduced in macOS 10.14.
    let accent = if version.majorVersion > 10
        || (version.majorVersion == 10 && version.minorVersion >= 14)
    {
        NSColor::controlAccentColor()
            .colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())
            .map(|color| {
                [
                    color.redComponent(),
                    color.greenComponent(),
                    color.blueComponent(),
                ]
                .map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8)
            })
    } else {
        None
    };
    NativeSnapshot {
        effects_available: true,
        reduced: workspace.accessibilityDisplayShouldReduceTransparency()
            || workspace.accessibilityDisplayShouldIncreaseContrast(),
        accent,
    }
}

pub(super) fn observe(app: &AppHandle) -> bool {
    // SAFETY: these exported AppKit notification names are immutable static
    // NSStrings. The block captures only a Send+Sync AppHandle, and schedules
    // AppKit/window work on Tauri's main thread. No notification payload is used.
    unsafe {
        for (center, name) in [
            (
                NSWorkspace::sharedWorkspace().notificationCenter(),
                NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification,
            ),
            (
                NSNotificationCenter::defaultCenter(),
                NSSystemColorsDidChangeNotification,
            ),
        ] {
            let handle = app.clone();
            let block = block2::RcBlock::new(move |_| super::schedule_refresh(&handle));
            let token =
                center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &block);
            OBSERVERS.with(|observers| observers.borrow_mut().push((center, token)));
        }
    }
    true
}

pub(super) fn stop() {
    OBSERVERS.with(|observers| {
        for (center, token) in observers.borrow_mut().drain(..) {
            // SAFETY: each token was registered with this retained center.
            unsafe {
                center.removeObserver((*token).as_ref());
            }
        }
    });
}
