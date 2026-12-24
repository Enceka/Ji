package app.ji.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.io.ByteArrayOutputStream
import java.util.Base64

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
    bgApp = Color(0xFFF6F3EC),
    bgSurface = Color(0xFFFFFEFB),
    bgSubtle = Color(0xFFEFECE3),
    borderSubtle = Color(0xFFE7E1D5),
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

fun defaultSeverityLabels(scale: Int): List<String> = when {
    scale <= 1 -> emptyList()
    scale == 2 -> listOf("轻度", "明显")
    scale == 3 -> listOf("轻微", "中度", "严重")
    scale == 4 -> listOf("轻微", "中度", "较重", "严重")
    else -> listOf("轻微", "偏轻", "中度", "较重", "严重")
}

fun severityLabel(level: Int, scale: Int = 5, customLabels: List<String>? = null): String {
    if (customLabels != null && level in 1..customLabels.size) {
        val c = customLabels[level - 1].trim()
        if (c.isNotEmpty()) return c
    }
    val defs = defaultSeverityLabels(scale)
    return if (level in 1..defs.size) defs[level - 1] else "${level}级"
}

@Composable
fun TopicIconView(icon: String?, sizeDp: Dp = 18.dp) {
    val raw = icon?.takeIf { it.isNotBlank() } ?: "✦"
    if (raw.startsWith("data:image/")) {
        val bmp = remember(raw) {
            runCatching {
                val b64 = raw.substringAfter(",")
                val bytes = Base64.getDecoder().decode(b64)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
            }.getOrNull()
        }
        if (bmp != null) {
            Image(
                bitmap = bmp,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.size(sizeDp).clip(RoundedCornerShape(sizeDp * 0.28f)),
            )
            return
        }
    }
    Text(raw, fontSize = (sizeDp.value * 0.85f).sp)
}

fun compressImageUriToDataUri(context: Context, uri: Uri, maxDim: Int = 96): String? = runCatching {
    val input = context.contentResolver.openInputStream(uri) ?: return null
    val src = input.use { BitmapFactory.decodeStream(it) } ?: return null
    val side = minOf(src.width, src.height)
    val sx = (src.width - side) / 2
    val sy = (src.height - side) / 2
    val square = Bitmap.createBitmap(src, sx, sy, side, side)
    val scaled = Bitmap.createScaledBitmap(square, maxDim, maxDim, true)
    val out = ByteArrayOutputStream()
    scaled.compress(Bitmap.CompressFormat.JPEG, 82, out)
    "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(out.toByteArray())
}.getOrNull()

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
