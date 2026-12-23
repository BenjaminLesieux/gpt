//! Orphée companion — resident menu-bar app.
//!
//! The Rust layer stays deliberately thin: windows, tray, global shortcut,
//! storage and file watching. Every bit of Guitar Pro domain logic lives in
//! TypeScript (`packages/score-core`).

mod adopt;
mod auth;
mod branch;
mod commands;
mod config;
mod deep_link;
mod error;
mod events;
mod git;
mod guitar_pro;
mod hub;
mod migrate;
mod normalize;
mod panel;
mod pull;
mod push;
mod remote;
mod resolve;
mod secrets;
mod shortcut;
mod state;
mod tray;
mod update;
mod watcher;
mod window;

use tauri::Manager;

use crate::state::AppState;

/// Label of the always-alive hotkey panel. Created hidden at startup and only
/// ever shown/hidden — never recreated, so the hotkey feels instant.
pub const PANEL_LABEL: &str = "panel";
/// Label of the lazily created extended window.
pub const EXTENDED_LABEL: &str = "extended";

/// See the window event handler: blur-to-dismiss is disabled while developing.
const HIDE_PANEL_ON_BLUR: bool = !cfg!(debug_assertions);

pub fn run() {
    let builder = tauri::Builder::default();

    // First, so a second copy exits before it builds anything. Its link is
    // forwarded to the deep-link handler; the window is this event's share,
    // like `RunEvent::Reopen` on macOS.
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        if let Err(err) = window::open_extended(app) {
            eprintln!("[orphee] could not reopen the window: {err}");
        }
    }));

    builder
        .plugin(tauri_plugin_dialog::init())
        // The scheme itself is declared in tauri.conf.json and registered by
        // the bundle's Info.plist (the NSIS installer's registry keys on
        // Windows), so this can only be exercised from an installed app —
        // never under `tauri dev`.
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            commands::toggle_panel,
            commands::hide_panel,
            commands::open_extended_window,
            commands::list_tracked_files,
            commands::track_file,
            commands::pick_and_track_file,
            commands::untrack_file,
            commands::get_active_file,
            commands::set_active_file,
            commands::guitar_pro_binding,
            commands::request_accessibility,
            commands::commit_named,
            commands::has_pending_change,
            commands::list_versions,
            commands::list_branches,
            commands::switch_branch,
            commands::list_snapshots,
            commands::get_version_blob,
            commands::restore_version,
            commands::set_remote,
            commands::push_status,
            commands::sync_state,
            commands::fetch_remote,
            commands::pull_remote,
            commands::adopt_remote,
            commands::pick_and_adopt_remote,
            commands::peek_claim,
            commands::adopt_claim,
            commands::update_ready,
            commands::restart_to_update,
            commands::show_conflicts,
            commands::conflict_sides,
            commands::save_choices,
            commands::commit_resolution,
            commands::land_branch,
            commands::set_ask_first,
            commands::ask_first,
            commands::scores,
            commands::adopt_score,
            commands::auth_state,
            commands::sign_in,
            commands::sign_out,
        ])
        .setup(|app| {
            // The resting state: menu-bar resident, no dock icon of its own.
            // `window::open_extended` promotes it and back (see `show_in_dock`).
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let data_dir = app.path().app_data_dir()?;
            migrate::run(&data_dir)?;
            std::fs::create_dir_all(&data_dir)?;

            let state = AppState::load(data_dir)?;
            state.watch()?;
            app.manage(state);
            watcher::start(app.handle().clone());
            push::start(app.handle().clone());
            update::start(app.handle().clone());
            auth::start(app.handle().clone());

            tray::init(app.handle())?;
            shortcut::init(app.handle())?;
            // Before the run loop: a link that started the app arrives as
            // soon as it turns, and `open_extended` below must not be what
            // decides which window is in front.
            deep_link::init(app.handle());

            // Launching the bundle has to put something on screen. Someone who
            // double-clicks the app is asking for the app, not for a menu-bar
            // icon they then have to find.
            window::open_extended(app.handle())?;

            Ok(())
        })
        .on_window_event(|window, event| {
            // The panel is a transient overlay: losing focus dismisses it.
            // Off in debug builds — opening devtools steals focus and the panel
            // would vanish from under you — and while a native modal is up.
            if HIDE_PANEL_ON_BLUR && window.label() == PANEL_LABEL && !panel::is_held() {
                if let tauri::WindowEvent::Focused(false) = event {
                    let _ = window.hide();
                }
            }

            // Closing the extended window hides it instead of destroying it, so
            // reopening from the tray is instant and the app keeps running.
            if window.label() == EXTENDED_LABEL {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    window::hide_extended(window.app_handle());
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building the Orphée companion")
        .run(|app, event| {
            // Opening an app that is already running does not start a second
            // copy — AppKit sends this instead. Without it, clicking Orphée
            // in the dock or Spotlight would do nothing at all.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                if let Err(err) = window::open_extended(app) {
                    eprintln!("[orphee] could not reopen the window: {err}");
                }
            }

            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
