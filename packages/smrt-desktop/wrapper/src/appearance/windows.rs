//! WinRT appearance events; no HWND messages or webview IPC are exposed.
use super::NativeSnapshot;
use std::cell::RefCell;
use tauri::AppHandle;
use windows::core::IInspectable;
use windows::Foundation::TypedEventHandler;
use windows::UI::ViewManagement::{AccessibilitySettings, UIColorType, UISettings};

struct Observers {
    ui: UISettings,
    accessibility: AccessibilitySettings,
    color: i64,
    effects: i64,
    contrast: i64,
}
impl Drop for Observers {
    fn drop(&mut self) {
        let _ = self.ui.RemoveColorValuesChanged(self.color);
        let _ = self.ui.RemoveAdvancedEffectsEnabledChanged(self.effects);
        let _ = self.accessibility.RemoveHighContrastChanged(self.contrast);
    }
}
thread_local! { static OBSERVERS: RefCell<Option<Observers>> = const { RefCell::new(None) }; }

pub(super) fn snapshot() -> NativeSnapshot {
    let Ok(ui) = UISettings::new() else {
        return NativeSnapshot::default();
    };
    let Ok(accessibility) = AccessibilitySettings::new() else {
        return NativeSnapshot::default();
    };
    let effects = ui.AdvancedEffectsEnabled().ok();
    let contrast = accessibility.HighContrast().ok();
    NativeSnapshot {
        // Missing settings interfaces are opaque without inventing an OS request.
        effects_available: effects.is_some() && contrast.is_some(),
        reduced: effects == Some(false) || contrast == Some(true),
        accent: ui
            .GetColorValue(UIColorType::Accent)
            .ok()
            .map(|c| [c.R, c.G, c.B]),
    }
}

pub(super) fn observe(app: &AppHandle) -> bool {
    let result = (|| -> windows::core::Result<Observers> {
        let ui = UISettings::new()?;
        let accessibility = AccessibilitySettings::new()?;
        let handle = app.clone();
        let color = ui.ColorValuesChanged(&TypedEventHandler::<UISettings, IInspectable>::new(
            move |_, _| {
                super::schedule_refresh(&handle);
                Ok(())
            },
        ))?;
        let handle = app.clone();
        let effects = match ui.AdvancedEffectsEnabledChanged(&TypedEventHandler::<
            UISettings,
            IInspectable,
        >::new(move |_, _| {
            super::schedule_refresh(&handle);
            Ok(())
        })) {
            Ok(token) => token,
            Err(error) => {
                let _ = ui.RemoveColorValuesChanged(color);
                return Err(error);
            }
        };
        let handle = app.clone();
        let contrast = match accessibility.HighContrastChanged(&TypedEventHandler::<
            AccessibilitySettings,
            IInspectable,
        >::new(move |_, _| {
            super::schedule_refresh(&handle);
            Ok(())
        })) {
            Ok(token) => token,
            Err(error) => {
                let _ = ui.RemoveColorValuesChanged(color);
                let _ = ui.RemoveAdvancedEffectsEnabledChanged(effects);
                return Err(error);
            }
        };
        Ok(Observers {
            ui,
            accessibility,
            color,
            effects,
            contrast,
        })
    })();
    match result {
        Ok(observers) => {
            OBSERVERS.with(|slot| *slot.borrow_mut() = Some(observers));
            true
        }
        Err(_) => false,
    }
}

pub(super) fn stop() {
    OBSERVERS.with(|slot| *slot.borrow_mut() = None);
}
