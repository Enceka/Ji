package app.ji.ui

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val controller = JiAppController(applicationContext)
        setContent {
            JiTheme(controller.themePref) { palette ->
                if (controller.needsOnboarding) {
                    OnboardingScreen(controller, palette)
                } else {
                    var tab by remember { mutableStateOf(0) }
                    BackHandler(enabled = tab != 0) {
                        tab = 0
                    }
                    val tabs = listOf(
                        "记录" to "✦",
                        "回顾" to "◫",
                        "规律" to "◈",
                        "设置" to "⚙",
                    )
                    Scaffold(
                        containerColor = palette.bgApp,
                        bottomBar = {
                            Column {
                                HorizontalDivider(thickness = 0.8.dp, color = palette.borderSubtle)
                                NavigationBar(
                                    containerColor = palette.bgSurface,
                                    tonalElevation = 0.dp,
                                ) {
                                    tabs.forEachIndexed { idx, (label, icon) ->
                                        NavigationBarItem(
                                            selected = tab == idx,
                                            onClick = { tab = idx },
                                            icon = { Text(icon, fontSize = 18.sp) },
                                            label = { Text(label, fontSize = 11.sp) },
                                            colors = NavigationBarItemDefaults.colors(
                                                selectedIconColor = palette.accent,
                                                selectedTextColor = palette.accent,
                                                indicatorColor = palette.accentSoft,
                                                unselectedIconColor = palette.textTertiary,
                                                unselectedTextColor = palette.textTertiary,
                                            ),
                                        )
                                    }
                                }
                            }
                        },
                    ) { innerPadding ->
                        Box(modifier = Modifier.padding(innerPadding)) {
                            when (tab) {
                                0 -> RecordScreen(controller, palette)
                                1 -> ReviewScreen(controller, palette)
                                2 -> InsightsScreen(controller, palette)
                                else -> SettingsScreen(controller, palette)
                            }
                        }
                    }
                }
            }
        }
    }
}
