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
import org.json.JSONObject

data class InterfaceStyle(
    val id: String,
    val label: String,
    val topicLayout: String,
    val cardRadius: Dp,
    val controlRadius: Dp,
    val elevation: Dp,
    val tileColors: List<Color>,
    val themes: JSONObject,
    val light: JSONObject,
    val dark: JSONObject,
) {
    companion object {
        fun load(context: Context): List<InterfaceStyle> {
            val tokens = context.assets.open("design-tokens.json").bufferedReader().use { JSONObject(it.readText()) }
            val styles = tokens.getJSONArray("styles")
            val tiles = tokens.getJSONArray("tileColors")
            val colors = List(tiles.length()) { Color(android.graphics.Color.parseColor(tiles.getString(it))) }
            return List(styles.length()) { index ->
                val item = styles.getJSONObject(index)
                InterfaceStyle(
                    item.getString("id"), item.getString("label"), item.getString("topicLayout"),
                    item.getInt("cardRadius").dp, item.getInt("controlRadius").dp,
                    item.getInt("elevation").dp, colors,
                    tokens.getJSONObject("themes"), item.getJSONObject("light"), item.getJSONObject("dark"),
                )
            }
        }
    }
}

data class JiPalette(
    val style: InterfaceStyle,
    val isDark: Boolean,
    val onAccent: Color,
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
    val fab: Color,
    val onFab: Color,
    val warmBg: Color,
    val warmBorder: Color,
    val warmText: Color,
    val danger: Color,
    val sev: List<Color>,
)

private fun InterfaceStyle.palette(isDark: Boolean): JiPalette {
    val overrides = if (isDark) dark else light
    val base = themes.getJSONObject(if (isDark) "dark" else "light")
    fun color(key: String): Color {
        val value = overrides.optString(key, base.getString(key))
        return Color(android.graphics.Color.parseColor(value))
    }
    val accentColor = color("accent")
    val onAccentColor = color("onAccent")
    val fabColor = overrides.optString("fab").takeIf { it.isNotEmpty() }
        ?.let { Color(android.graphics.Color.parseColor(it)) } ?: accentColor
    val onFabColor = overrides.optString("onFab").takeIf { it.isNotEmpty() }
        ?.let { Color(android.graphics.Color.parseColor(it)) } ?: onAccentColor
    val severity = base.getJSONArray("severity")
    return JiPalette(
        style = this,
        isDark = isDark,
        onAccent = onAccentColor,
        bgApp = color("bgApp"),
        bgSurface = color("bgSurface"),
        bgSubtle = color("bgSubtle"),
        borderSubtle = color("borderSubtle"),
        textPrimary = color("textPrimary"),
        textSecondary = color("textSecondary"),
        textTertiary = color(if (id == "paper") "textTertiary" else "textSecondary"),
        accent = accentColor,
        accentSoft = color("accentSoft"),
        accentText = color("accentText"),
        fab = fabColor,
        onFab = onFabColor,
        warmBg = if (isDark) Color(0xFF2C2418) else color("warmBg"),
        warmBorder = if (isDark) Color(0xFF5A4524) else color("warmBorder"),
        warmText = color("warmText"),
        danger = color("danger"),
        sev = List(severity.length()) { Color(android.graphics.Color.parseColor(severity.getString(it))) },
    )
}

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
    style: InterfaceStyle,
    content: @Composable (JiPalette) -> Unit,
) {
    val isDark = when (themePref) {
        "dark" -> true
        "light" -> false
        else -> isSystemInDarkTheme()
    }
    val palette = remember(style, isDark) { style.palette(isDark) }
    val base = if (isDark) darkColorScheme() else lightColorScheme()
    val colorScheme = base.copy(
        primary = palette.accent,
        background = palette.bgApp,
        surface = palette.bgSurface,
        onPrimary = palette.onAccent,
        onBackground = palette.textPrimary,
        onSurface = palette.textPrimary,
        onSurfaceVariant = palette.textSecondary,
        secondaryContainer = palette.accentSoft,
        onSecondaryContainer = palette.accentText,
    )
    MaterialTheme(colorScheme = colorScheme) {
        content(palette)
    }
}
