package app.ji.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val ONBOARDING_ICONS = listOf("📝", "✦", "☀️", "🌙", "☕", "🌿", "🏃", "⭐")

@Composable
fun OnboardingScreen(controller: JiAppController, palette: JiPalette) {
    var name by remember { mutableStateOf("") }
    var icon by remember { mutableStateOf("📝") }
    var quantified by remember { mutableStateOf(false) }
    var tagsText by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgApp)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 18.dp, vertical = 28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Spacer(Modifier.height(10.dp))
        Box(
            modifier = Modifier
                .size(52.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(palette.accent),
            contentAlignment = Alignment.Center,
        ) {
            Text("记", color = palette.onAccent, fontSize = 24.sp, fontWeight = FontWeight.Bold)
        }
        Text("想记点什么？", fontSize = 24.sp, fontWeight = FontWeight.Bold, color = palette.textPrimary)
        Text("选一件常做的事，给它起个名字。", fontSize = 14.sp, color = palette.textSecondary)
        Text("记录时可附上天气，月底再回看规律。", fontSize = 14.sp, color = palette.textSecondary)

        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(palette.style.cardRadius),
            color = palette.bgSurface,
            border = BorderStroke(1.dp, palette.borderSubtle),
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {

                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("事件名称") },
                    placeholder = { Text("例如，散步", fontSize = 13.sp) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                Text("图标", fontSize = 12.sp, color = palette.textSecondary)
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                ) {
                    ONBOARDING_ICONS.forEach { em ->
                        val active = icon == em
                        Surface(
                            shape = RoundedCornerShape(palette.style.controlRadius),
                            color = if (active) palette.accentSoft else palette.bgSubtle,
                            border = BorderStroke(1.dp, if (active) palette.accent else Color.Transparent),
                            modifier = Modifier.clickable { icon = em },
                        ) {
                            Text(em, fontSize = 16.sp, modifier = Modifier.padding(horizontal = 11.dp, vertical = 6.dp))
                        }
                    }
                }

                Text("记录方式", fontSize = 12.sp, color = palette.textSecondary)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(false to "仅记次数", true to "1–5 级程度").forEach { (isQ, label) ->
                        val active = quantified == isQ
                        Surface(
                            shape = RoundedCornerShape(palette.style.controlRadius),
                            color = if (active) palette.accentSoft else palette.bgSubtle,
                            border = BorderStroke(1.dp, if (active) palette.accent else palette.borderSubtle),
                            modifier = Modifier.clickable { quantified = isQ },
                        ) {
                            Text(
                                label,
                                fontSize = 12.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                                color = if (active) palette.accentText else palette.textSecondary,
                                modifier = Modifier.padding(horizontal = 13.dp, vertical = 7.dp),
                            )
                        }
                    }
                }

                OutlinedTextField(
                    value = tagsText,
                    onValueChange = { tagsText = it },
                    label = { Text("常用标签（选填）") },
                    placeholder = { Text("用空格或逗号分隔", fontSize = 12.sp) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                Spacer(Modifier.height(2.dp))
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(
                        onClick = { controller.completeOnboarding() },
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("先逛逛")
                    }
                    Button(
                        enabled = name.trim().isNotEmpty(),
                        onClick = {
                            val trimmed = name.trim()
                            if (trimmed.isEmpty()) return@Button
                            val tags = tagsText.split(Regex("[,，、\\s]+"))
                                .map { it.trim() }
                                .filter { it.isNotEmpty() }
                                .take(8)
                            controller.createTopic(
                                name = trimmed,
                                icon = icon,
                                scale = if (quantified) 5 else 1,
                                quickTags = tags,
                            )
                            controller.completeOnboarding()
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                        modifier = Modifier.weight(1.6f),
                    ) {
                        Text("创建并开始")
                    }
                }
            }
        }
    }
}
