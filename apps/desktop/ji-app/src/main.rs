mod app;
mod text_input;
mod theme;
mod views;

use app::{JiDesktopApp, bind_app_keys};
use gpui::{App, Bounds, TitlebarOptions, WindowBounds, WindowOptions, prelude::*, px, size};
use text_input::bind_text_input_keys;

fn main() {
    gpui_platform::application().run(|cx: &mut App| {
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
            let fh = view.read(cx).focus_handle.clone();
            window.focus(&fh, cx);
            view
        })
        .detach();

        cx.activate(true);
    });
}
