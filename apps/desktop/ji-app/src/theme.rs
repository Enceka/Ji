use gpui::{Background, Hsla, Rgba, WindowBackgroundAppearance, linear_color_stop, linear_gradient, rgb, rgba};
use serde_json::Value;
use std::sync::LazyLock;

static TOKENS: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../../spec/design-tokens.json"))
        .expect("design tokens")
});

fn color(value: &Value) -> Rgba {
    let hex = value.as_str().expect("color token").trim_start_matches('#');
    rgb(u32::from_str_radix(hex, 16).expect("RGB color"))
}

#[derive(Debug, Clone, Copy)]
pub struct JiTheme {
    pub is_dark: bool,
    pub style_id: &'static str,
    pub topic_layout: &'static str,
    pub style_label: &'static str,
    pub card_radius: f32,
    pub control_radius: f32,
    pub on_accent: Rgba,
    pub bg_app: Rgba,
    pub page_gradient: Option<Background>,
    pub bg_surface: Rgba,
    pub bg_subtle: Rgba,
    pub border_subtle: Rgba,
    #[allow(dead_code)]
    pub border_strong: Rgba,
    pub text_primary: Rgba,
    pub text_secondary: Rgba,
    pub text_tertiary: Rgba,
    pub accent: Rgba,
    pub accent_soft: Rgba,
    pub accent_text: Rgba,
    pub warm_bg: Rgba,
    pub warm_border: Rgba,
    pub warm_text: Rgba,
    pub danger: Rgba,
    pub severity: [Rgba; 6],
}

impl JiTheme {
    fn styles() -> &'static [Value] {
        TOKENS["styles"].as_array().expect("interface styles")
    }

    pub fn presets(is_dark: bool) -> impl Iterator<Item = Self> {
        Self::styles()
            .iter()
            .map(move |style| Self::from_style(is_dark, style))
    }

    pub fn new(is_dark: bool, id: &str) -> Self {
        let styles = Self::styles();
        let style = styles
            .iter()
            .find(|style| style["id"] == id)
            .unwrap_or(&styles[0]);
        Self::from_style(is_dark, style)
    }

    fn from_style(is_dark: bool, style: &'static Value) -> Self {
        let mode = if is_dark { "dark" } else { "light" };
        let base = &TOKENS["themes"][mode];
        let palette = &style[mode];
        let get = |key: &str| color(palette.get(key).unwrap_or(&base[key]));
        let style_id = style["id"].as_str().expect("style id");
        let mut bg_surface = get("bgSurface");
        if style_id == "glass" {
            bg_surface.a = 0.78;
        }
        Self {
            is_dark,
            style_id,
            topic_layout: style["topicLayout"].as_str().expect("topic layout"),
            style_label: style["label"].as_str().expect("style label"),
            card_radius: style["cardRadius"].as_f64().unwrap_or_default() as f32,
            control_radius: style["controlRadius"].as_f64().unwrap_or_default() as f32,
            bg_app: get("bgApp"),
            page_gradient: (style_id == "glass").then(|| {
                let base = get("bgApp");
                let cool = get("sky").blend(get("lagoon").opacity(0.35));
                linear_gradient(
                    155.0,
                    linear_color_stop(base.blend(cool.opacity(0.64)), 0.0),
                    linear_color_stop(base.blend(get("twilight").opacity(0.45)), 1.0),
                )
            }),
            bg_surface,
            bg_subtle: get("bgSubtle"),
            border_subtle: get("borderSubtle"),
            border_strong: if style_id == "paper" {
                get("borderStrong")
            } else {
                get("textSecondary")
            },
            text_primary: get("textPrimary"),
            text_secondary: get("textSecondary"),
            text_tertiary: if style_id == "paper" {
                get("textTertiary")
            } else {
                get("textSecondary")
            },
            accent: get("accent"),
            on_accent: get("onAccent"),
            accent_soft: get("accentSoft"),
            accent_text: get("accentText"),
            warm_bg: if is_dark {
                rgba(0xD99B4C21)
            } else {
                get("warmBg")
            },
            warm_border: if is_dark {
                rgba(0xD99B4C4D)
            } else {
                get("warmBorder")
            },
            warm_text: get("warmText"),
            danger: get("danger"),
            severity: std::array::from_fn(|index| color(&base["severity"][index])),
        }
    }

    pub fn window_appearance(&self) -> WindowBackgroundAppearance {
        if self.style_id == "glass" {
            if cfg!(target_os = "macos") {
                return WindowBackgroundAppearance::Blurred;
            }
            if cfg!(target_os = "windows") {
                return WindowBackgroundAppearance::MicaBackdrop;
            }
        }
        WindowBackgroundAppearance::Opaque
    }

    pub fn tile_color(index: usize) -> Rgba {
        let tiles = TOKENS["tileColors"].as_array().expect("tile colors");
        color(&tiles[index % tiles.len()])
    }

    pub fn severity_color(&self, level: i32) -> Rgba {
        let idx = level.clamp(0, 5) as usize;
        self.severity[idx]
    }

    pub fn accent_hsla(&self) -> Hsla {
        self.accent.into()
    }
}
