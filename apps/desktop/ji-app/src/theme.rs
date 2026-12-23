use gpui::{Hsla, Rgba, rgb, rgba};

#[derive(Debug, Clone, Copy)]
pub struct JiTheme {
    pub is_dark: bool,
    pub bg_app: Rgba,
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
    /// Paper Light theme from spec/design-tokens.json
    pub fn light() -> Self {
        Self {
            is_dark: false,
            bg_app: rgb(0xF7F5F0),
            bg_surface: rgb(0xFFFFFF),
            bg_subtle: rgb(0xF1EEE7),
            border_subtle: rgb(0xE6E1D6),
            border_strong: rgb(0xD3CCC0),
            text_primary: rgb(0x1E1D1A),
            text_secondary: rgb(0x68645B),
            text_tertiary: rgb(0x9A958A),
            accent: rgb(0x2D6A62),
            accent_soft: rgb(0xE5F0EE),
            accent_text: rgb(0x1F4E48),
            warm_bg: rgb(0xFBF4E8),
            warm_border: rgb(0xEEDBB8),
            warm_text: rgb(0x7A5420),
            danger: rgb(0xC4533F),
            severity: [
                rgb(0xECE8DF),
                rgb(0xCFE3DC),
                rgb(0x93C4B5),
                rgb(0xE6B566),
                rgb(0xDC8452),
                rgb(0xC4533F),
            ],
        }
    }

    /// Ink Dark theme from spec/design-tokens.json
    pub fn dark() -> Self {
        Self {
            is_dark: true,
            bg_app: rgb(0x141412),
            bg_surface: rgb(0x1D1D1A),
            bg_subtle: rgb(0x252420),
            border_subtle: rgb(0x2E2D28),
            border_strong: rgb(0x3E3C35),
            text_primary: rgb(0xEFECE4),
            text_secondary: rgb(0xA6A196),
            text_tertiary: rgb(0x736F66),
            accent: rgb(0x52A89B),
            accent_soft: rgba(0x52A89B29),
            accent_text: rgb(0x8AD1C6),
            warm_bg: rgba(0xD99B4C21),
            warm_border: rgba(0xD99B4C4D),
            warm_text: rgb(0xE9BE82),
            danger: rgb(0xD45844),
            severity: [
                rgb(0x262521),
                rgb(0x254640),
                rgb(0x357065),
                rgb(0xB5863C),
                rgb(0xC46B3E),
                rgb(0xD45844),
            ],
        }
    }

    pub fn severity_color(&self, level: i32) -> Rgba {
        let idx = level.clamp(0, 5) as usize;
        self.severity[idx]
    }

    pub fn accent_hsla(&self) -> Hsla {
        self.accent.into()
    }
}
