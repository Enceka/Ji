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
    pub glass_card_bg: Option<Background>,
    pub glass_sidebar_bg: Option<Background>,
    pub glass_rim: Rgba,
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
    pub fab: Rgba,
    pub on_fab: Rgba,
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
        let is_glass = style_id == "glass";
        let raw_surface = get("bgSurface");
        let mut bg_surface = raw_surface;
        if is_glass {
            bg_surface.a = if is_dark { 0.50 } else { 0.56 };
        }
        let native_backdrop = cfg!(any(target_os = "macos", target_os = "windows"));
        let glass_rim = if is_glass {
            if is_dark {
                rgba(0xFFFFFF38)
            } else {
                rgba(0xFFFFFFD6)
            }
        } else {
            get("borderSubtle")
        };

        let accent = get("accent");
        let on_accent = get("onAccent");
        let fab = palette.get("fab").map(color).unwrap_or(accent);
        let on_fab = palette.get("onFab").map(color).unwrap_or(on_accent);

        Self {
            is_dark,
            style_id,
            topic_layout: style["topicLayout"].as_str().expect("topic layout"),
            style_label: style["label"].as_str().expect("style label"),
            card_radius: style["cardRadius"].as_f64().unwrap_or_default() as f32,
            control_radius: style["controlRadius"].as_f64().unwrap_or_default() as f32,
            bg_app: get("bgApp"),
            page_gradient: is_glass.then(|| {
                let app_bg = get("bgApp");
                let cool = get("sky").blend(get("lagoon").opacity(0.45));
                let top_tone = app_bg.blend(cool.opacity(0.76));
                let bottom_tone = app_bg.blend(get("twilight").opacity(0.62));
                let page_alpha = if native_backdrop {
                    if is_dark { 0.76 } else { 0.72 }
                } else {
                    1.0
                };
                linear_gradient(
                    148.0,
                    linear_color_stop(top_tone.opacity(page_alpha), 0.0),
                    linear_color_stop(bottom_tone.opacity(page_alpha), 1.0),
                )
            }),
            glass_card_bg: is_glass.then(|| {
                let (top_stop, bottom_stop) = if is_dark {
                    (
                        raw_surface.blend(rgba(0xFFFFFF1F)).opacity(0.68),
                        raw_surface.opacity(0.42),
                    )
                } else {
                    (rgba(0xFFFFFFC4), raw_surface.opacity(0.44))
                };
                linear_gradient(
                    145.0,
                    linear_color_stop(top_stop, 0.0),
                    linear_color_stop(bottom_stop, 1.0),
                )
            }),
            glass_sidebar_bg: is_glass.then(|| {
                let alpha_scale: f32 = if native_backdrop { 1.0 } else { 1.35 };
                let (top_stop, bottom_stop) = if is_dark {
                    (
                        raw_surface
                            .blend(rgba(0xFFFFFF16))
                            .opacity((0.60 * alpha_scale).min(0.92)),
                        raw_surface.opacity((0.40 * alpha_scale).min(0.86)),
                    )
                } else {
                    (
                        rgb(0xFFFFFF).opacity((0.62 * alpha_scale).min(0.92)),
                        raw_surface.opacity((0.38 * alpha_scale).min(0.86)),
                    )
                };
                linear_gradient(
                    165.0,
                    linear_color_stop(top_stop, 0.0),
                    linear_color_stop(bottom_stop, 1.0),
                )
            }),
            glass_rim,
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
            accent,
            on_accent,
            accent_soft: get("accentSoft"),
            accent_text: get("accentText"),
            fab,
            on_fab,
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
