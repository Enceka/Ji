package app.ji.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

data class JiPalette(
    val bgApp: Color,
    val bgSurface: Color,
    val bgSubtle: Color,
    val borderSubtle: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val textTertiary: Color,
    val accent: Color,
    val accentSoft: Color,
    val accentText: Color,
    val warmBg: Color,
    val warmBorder: Color,
    val warmText: Color,
    val danger: Color,
    val sev: List<Color>,
)

val LightJiPalette = JiPalette(
    bgApp = Color(0xFFF7F5F0),
    bgSurface = Color(0xFFFFFFFF),
    bgSubtle = Color(0xFFF1EEE7),
    borderSubtle = Color(0xFFE6E1D6),
    textPrimary = Color(0xFF1E1D1A),
    textSecondary = Color(0xFF68645B),
    textTertiary = Color(0xFF9A958A),
    accent = Color(0xFF2D6A62),
    accentSoft = Color(0xFFE5F0EE),
    accentText = Color(0xFF1F4E48),
    warmBg = Color(0xFFFBF4E8),
    warmBorder = Color(0xFFEEDBB8),
    warmText = Color(0xFF7A5420),
    danger = Color(0xFFC4533F),
    sev = listOf(
        Color(0xFFECE8DF),
        Color(0xFFCFE3DC),
        Color(0xFF93C4B5),
        Color(0xFFE6B566),
        Color(0xFFDC8452),
        Color(0xFFC4533F),
    ),
)

val DarkJiPalette = JiPalette(
    bgApp = Color(0xFF141412),
    bgSurface = Color(0xFF1D1D1A),
    bgSubtle = Color(0xFF252420),
    borderSubtle = Color(0xFF2E2D28),
    textPrimary = Color(0xFFEFECE4),
    textSecondary = Color(0xFFA6A196),
    textTertiary = Color(0xFF736F66),
    accent = Color(0xFF52A89B),
    accentSoft = Color(0xFF203532),
    accentText = Color(0xFF8AD1C6),
    warmBg = Color(0xFF2C2418),
    warmBorder = Color(0xFF5A4524),
    warmText = Color(0xFFE9BE82),
    danger = Color(0xFFD45844),
    sev = listOf(
        Color(0xFF262521),
        Color(0xFF254640),
        Color(0xFF357065),
        Color(0xFFB5863C),
        Color(0xFFC46B3E),
        Color(0xFFD45844),
    ),
)

fun severityLabel(level: Int): String = when (level) {
    1 -> "轻微"
    2 -> "偏轻"
    3 -> "中度"
    4 -> "较重"
    5 -> "严重"
    else -> "${level}级"
}

@Composable
fun JiTheme(
    themePref: String,
    content: @Composable (JiPalette) -> Unit,
) {
    val isDark = when (themePref) {
        "dark" -> true
        "light" -> false
        else -> isSystemInDarkTheme()
    }
    val palette = if (isDark) DarkJiPalette else LightJiPalette
    val colorScheme = if (isDark) {
        darkColorScheme(
            primary = palette.accent,
            background = palette.bgApp,
            surface = palette.bgSurface,
            onPrimary = Color.White,
            onBackground = palette.textPrimary,
            onSurface = palette.textPrimary,
        )
    } else {
        lightColorScheme(
            primary = palette.accent,
            background = palette.bgApp,
            surface = palette.bgSurface,
            onPrimary = Color.White,
            onBackground = palette.textPrimary,
            onSurface = palette.textPrimary,
        )
    }
    MaterialTheme(colorScheme = colorScheme) {
        content(palette)
    }
}
