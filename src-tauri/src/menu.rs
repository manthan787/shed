//! The macOS menu bar. Windows and Linux keep a menu-less window: Shed's
//! own toolbar has the same commands there.
//!
//! Items that act in the app (open, import, settings, updates, shortcuts)
//! are sent to the UI as a `menu` event carrying the item's id; links open
//! in the browser from here.

use tauri::menu::{AboutMetadataBuilder, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{App, Emitter, Runtime};

const WEBSITE: &str = "https://manthan.io/shed/";
const ISSUES: &str = "https://github.com/manthan787/shed/issues/new";

pub fn install<R: Runtime>(app: &App<R>) -> tauri::Result<()> {
    let h = app.handle();
    let item = |id: &str, text: &str, accel: Option<&str>| {
        let b = MenuItemBuilder::with_id(id, text);
        match accel {
            Some(a) => b.accelerator(a).build(h),
            None => b.build(h),
        }
    };

    let about = AboutMetadataBuilder::new()
        .website(Some(WEBSITE))
        .website_label(Some("manthan.io/shed"))
        .build();
    let shed = SubmenuBuilder::new(h, "Shed")
        .about(Some(about))
        .item(&item("updates", "Check for Updates…", None)?)
        .separator()
        .item(&item("settings", "Settings…", Some("CmdOrCtrl+,"))?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file = SubmenuBuilder::new(h, "File")
        .item(&item("open", "Open Audio File…", Some("CmdOrCtrl+O"))?)
        .item(&item("import", "Import from Link…", Some("CmdOrCtrl+L"))?)
        .separator()
        .close_window()
        .build()?;
    // Undo and Redo go to Shed (sheet edits, deleted takes); text fields get
    // the browser's own undo from the UI when they have focus.
    let edit = SubmenuBuilder::new(h, "Edit")
        .item(&item("undo", "Undo", Some("CmdOrCtrl+Z"))?)
        .item(&item("redo", "Redo", Some("Shift+CmdOrCtrl+Z"))?)
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let window = SubmenuBuilder::new(h, "Window")
        .minimize()
        .maximize()
        .separator()
        .fullscreen()
        .build()?;
    let help = SubmenuBuilder::new(h, "Help")
        .item(&item(
            "shortcuts",
            "Keyboard Shortcuts",
            Some("CmdOrCtrl+/"),
        )?)
        .separator()
        .item(&item("website", "Shed Website", None)?)
        .item(&item("issue", "Report an Issue or Idea…", None)?)
        .build()?;

    let menu = MenuBuilder::new(h)
        .items(&[&shed, &file, &edit, &window, &help])
        .build()?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| match event.id().as_ref() {
        "website" => open_url(WEBSITE),
        "issue" => open_url(ISSUES),
        id => {
            let _ = app.emit("menu", id.to_string());
        }
    });
    Ok(())
}

fn open_url(url: &str) {
    let _ = std::process::Command::new("open").arg(url).spawn();
}
