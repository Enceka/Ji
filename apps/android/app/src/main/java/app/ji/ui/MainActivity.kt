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
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Surface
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
    val barElevation = when (style) {
        "material1" -> 4.dp
        "material2" -> 3.dp
        else -> 0.dp
    }
    Surface(
        color = background,
        shadowElevation = barElevation,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column {
            if (style == "material2" || style == "paper") {
                HorizontalDivider(thickness = 0.8.dp, color = palette.borderSubtle)
            }
            Row(
                Modifier.fillMaxWidth().selectableGroup()
                    .padding(if (style == "material1" || style == "material2") 0.dp else 5.dp),
            ) {
                tabLabels.forEachIndexed { index, label ->
                    val selected = index == current
                    val ink = when {
                        style == "material1" -> palette.onAccent.copy(alpha = if (selected) 1f else 0.76f)
                        style == "material2" && selected -> palette.accent
                        selected -> palette.accentText
                        else -> palette.textSecondary
                    }
                    val cellHighlight = when {
                        !selected || style == "material1" || style == "material2" || style == "material3" || style == "metro" -> Color.Transparent
                        else -> palette.accentSoft
                    }
                    Box(
                        Modifier.weight(1f).heightIn(min = if (style == "material3") 52.dp else 48.dp)
                            .background(cellHighlight, RoundedCornerShape(palette.style.controlRadius))
                            .selectable(selected = selected, role = Role.Tab, onClick = { select(index) }),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (style == "material3") {
                            Box(
                                Modifier
                                    .background(
                                        if (selected) palette.accentSoft else Color.Transparent,
                                        RoundedCornerShape(999.dp),
                                    )
                                    .padding(horizontal = 18.dp, vertical = 5.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    label,
                                    color = ink,
                                    maxLines = 1,
                                    fontSize = 13.sp,
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                                )
                            }
                        } else {
                            Text(
                                label,
                                color = ink,
                                maxLines = 1,
                                fontSize = if (style == "metro") 20.sp else 14.sp,
                                fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            )
                        }
                        if (selected && style == "material1") {
                            Spacer(
                                Modifier.align(Alignment.BottomCenter)
                                    .fillMaxWidth()
                                    .height(3.dp)
                                    .background(palette.fab),
                            )
                        } else if (selected && style == "material2") {
                            Spacer(
                                Modifier.align(Alignment.BottomCenter)
                                    .width(36.dp)
                                    .height(3.dp)
                                    .background(
                                        palette.accent,
                                        RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp),
                                    ),
                            )
                        }
                    }
                }
            }
        }
    }
}
