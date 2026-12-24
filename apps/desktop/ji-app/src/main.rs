mod app;
mod text_input;
mod theme;
mod views;

use app::{JiDesktopApp, bind_app_keys};
use gpui::{App, Bounds, TitlebarOptions, WindowBounds, WindowOptions, prelude::*, px, size};
use text_input::bind_text_input_keys;

fn main() {
    gpui_platform::application().run(|cx: &mut App| {
        #[cfg(target_os = "macos")]
        apply_macos_dock_icon();

        bind_app_keys(cx);
        bind_text_input_keys(cx);

        let bounds = Bounds::centered(None, size(px(1020.0), px(720.0)), cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            titlebar: Some(TitlebarOptions {
                title: Some("记".into()),
                appears_transparent: false,
                traffic_light_position: None,
            }),
            ..Default::default()
        };

        cx.open_window(options, |window, cx| {
            let view = cx.new(JiDesktopApp::new);
            window.set_background_appearance(view.read(cx).theme.window_appearance());
            let fh = view.read(cx).focus_handle.clone();
            window.focus(&fh, cx);
            view
        })
        .detach();

        cx.activate(true);
    });
}

#[cfg(target_os = "macos")]
fn apply_macos_dock_icon() {
    use std::ffi::{CString, c_char, c_void};
    static ICON_PNG: &[u8] = include_bytes!("../../assets/AppIcon.png");

    #[link(name = "objc", kind = "dylib")]
    unsafe extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
    }

    unsafe {
        let cls = |s: &str| {
            let c = CString::new(s).unwrap();
            objc_getClass(c.as_ptr())
        };
        let sel = |s: &str| {
            let c = CString::new(s).unwrap();
            sel_registerName(c.as_ptr())
        };

        let msg_ptr: unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void =
            std::mem::transmute(objc_msgSend as *const ());
        let msg_data: unsafe extern "C" fn(*mut c_void, *mut c_void, *const u8, usize) -> *mut c_void =
            std::mem::transmute(objc_msgSend as *const ());
        let msg_one: unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> *mut c_void =
            std::mem::transmute(objc_msgSend as *const ());
        let msg_void_one: unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void) =
            std::mem::transmute(objc_msgSend as *const ());

        let ns_data_cls = cls("NSData");
        let ns_image_cls = cls("NSImage");
        let ns_app_cls = cls("NSApplication");
        if ns_data_cls.is_null() || ns_image_cls.is_null() || ns_app_cls.is_null() {
            return;
        }
        let data = msg_data(
            ns_data_cls,
            sel("dataWithBytes:length:"),
            ICON_PNG.as_ptr(),
            ICON_PNG.len(),
        );
        if data.is_null() {
            return;
        }
        let img_alloc = msg_ptr(ns_image_cls, sel("alloc"));
        let img = msg_one(img_alloc, sel("initWithData:"), data);
        if img.is_null() {
            return;
        }
        let app = msg_ptr(ns_app_cls, sel("sharedApplication"));
        if !app.is_null() {
            msg_void_one(app, sel("setApplicationIconImage:"), img);
        }
    }
}
