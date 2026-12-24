package app.ji.ui

import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
        val controller = JiAppController(applicationContext)
        setContent {
            JiTheme(controller.themePref, controller.interfaceStyle) { palette ->
                // Three-button icons can follow the device theme even when the app overrides it.
                val navigationDark = isSystemInDarkTheme()
                val navigationColor = when {
                    navigationDark == palette.isDark -> palette.bgApp
                    navigationDark -> Color.Black
                    else -> Color.White
                }
                SideEffect {
                    val bars = WindowCompat.getInsetsController(window, window.decorView)
                    bars.isAppearanceLightStatusBars = !palette.isDark
                    bars.isAppearanceLightNavigationBars = !navigationDark
                }
                Box(
                    Modifier.fillMaxSize().background(navigationColor).navigationBarsPadding()
                        .background(palette.bgApp).windowInsetsPadding(WindowInsets.safeDrawing),
                ) {
                    if (controller.needsOnboarding) {
                        OnboardingScreen(controller, palette)
                    } else {
                        MainTabs(controller, palette)
                    }
                }
            }
        }
    }
}

@Composable
private fun MainTabs(controller: JiAppController, palette: JiPalette) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    BackHandler(enabled = tab != 0) { tab = 0 }
    val topTabs = palette.style.id == "material1" || palette.style.id == "metro"
    val glass = palette.style.id == "glass"
    val backdrop = rememberGlassSource(glass)
    val navigation: @Composable () -> Unit = { TabStrip(palette, tab) { tab = it } }

    Column {
        if (topTabs) navigation()
        Box(Modifier.weight(1f)) {
            Box(Modifier.fillMaxSize().captureGlass(backdrop)) {
                if (glass) GlassBackground(palette)
                when (tab) {
                    0 -> RecordScreen(controller, palette)
                    1 -> ReviewScreen(controller, palette)
                    2 -> InsightsScreen(controller, palette)
                    else -> SettingsScreen(controller, palette)
                }
            }
            if (glass) {
                GlassDock(backdrop, palette, tab, Modifier.align(Alignment.BottomCenter)) { tab = it }
            }
        }
        if (!topTabs && !glass) navigation()
    }
}

internal val tabLabels = listOf("记录", "回顾", "规律", "设置")

@Composable
private fun TabStrip(palette: JiPalette, current: Int, select: (Int) -> Unit) {
    val style = palette.style.id
    val background = when (style) {
        "material1" -> palette.accent
        "metro" -> palette.bgApp
        else -> palette.bgSurface
    }
    Row(
        Modifier.fillMaxWidth().background(background).selectableGroup()
            .padding(if (style == "material1") 0.dp else 5.dp),
    ) {
        tabLabels.forEachIndexed { index, label ->
            val selected = index == current
            val ink = when {
                style == "material1" -> palette.onAccent.copy(alpha = if (selected) 1f else 0.8f)
                selected -> palette.accentText
                else -> palette.textSecondary
            }
            val highlight = when {
                !selected || style == "material1" || style == "metro" -> Color.Transparent
                else -> palette.accentSoft
            }
            Box(
                Modifier.weight(1f).heightIn(min = 48.dp)
                    .background(highlight, RoundedCornerShape(palette.style.controlRadius))
                    .selectable(selected = selected, role = Role.Tab, onClick = { select(index) }),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label, color = ink, maxLines = 1,
                    fontSize = if (style == "metro") 20.sp else 14.sp,
                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                )
                if (selected && style == "material1") {
                    Spacer(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(3.dp).background(ink))
                }
            }
        }
    }
}
