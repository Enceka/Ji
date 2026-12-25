package app.ji.ui

import android.Manifest
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.health.connect.client.PermissionController
import app.ji.core.*
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.roundToInt

@Composable
private fun JiCard(palette: JiPalette, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val styleId = palette.style.id
    if (styleId == "glass") {
        Column(
            modifier.fillMaxWidth().glassSurface(palette, palette.style.cardRadius).padding(16.dp),
            content = content,
        )
        return
    }
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(palette.style.cardRadius),
        color = palette.bgSurface,
        shadowElevation = palette.style.elevation,
        border = if (styleId == "material1" || styleId == "material3") null else BorderStroke(0.9.dp, palette.borderSubtle),
    ) {
        Column(modifier = Modifier.padding(16.dp), content = content)
    }
}

@Composable
private fun PillChip(
    text: String,
    active: Boolean,
    palette: JiPalette,
    onClick: () -> Unit,
) {
    val styleId = palette.style.id
    if (styleId == "glass") {
        Box(
            modifier = Modifier
                .glassSurface(palette, palette.style.controlRadius, active = active)
                .clip(RoundedCornerShape(palette.style.controlRadius))
                .clickable(onClick = onClick)
                .padding(horizontal = 13.dp, vertical = 7.dp),
        ) {
            Text(
                text = text,
                fontSize = 12.sp,
                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                color = if (active) palette.accentText else palette.textSecondary,
                maxLines = 1,
            )
        }
        return
    }
    val chipRadius = if (styleId == "material3") 8.dp else palette.style.controlRadius
    val chipColor = when {
        styleId == "material1" && active -> palette.accent
        active -> palette.accentSoft
        styleId == "material3" -> Color.Transparent
        else -> palette.bgSurface
    }
    val chipInk = when {
        styleId == "material1" && active -> palette.onAccent
        active -> palette.accentText
        else -> palette.textSecondary
    }
    val chipBorder = when {
        styleId == "material1" -> null
        (styleId == "material2" || styleId == "material3") && active -> null
        active -> BorderStroke(1.dp, palette.accent)
        else -> BorderStroke(0.9.dp, palette.borderSubtle)
    }
    val chipElevation = if (styleId == "material1") (if (active) 2.dp else 1.dp) else 0.dp
    Surface(
        shape = RoundedCornerShape(chipRadius),
        color = chipColor,
        shadowElevation = chipElevation,
        border = chipBorder,
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(
            text = text,
            fontSize = 12.sp,
            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
            color = chipInk,
            maxLines = 1,
            modifier = Modifier.padding(horizontal = 13.dp, vertical = 7.dp),
        )
    }
}

// MARK: - 1. Record Screen

@Composable
fun RecordScreen(controller: JiAppController, palette: JiPalette) {
    var quickTopic by remember { mutableStateOf<EventTopic?>(null) }
    var quickBackfill by remember { mutableStateOf(false) }
    var editingEntry by remember { mutableStateOf<EntryWithContext?>(null) }
    var showManage by remember { mutableStateOf(false) }

    val layout = palette.style.topicLayout
    val first = controller.topics.firstOrNull()
    val open: (EventTopic) -> Unit = { quickBackfill = false; quickTopic = it }
    val today = LocalDate.now()
    val date = today.format(DateTimeFormatter.ofPattern("M月d日 · E", java.util.Locale.CHINA))
    val floating = layout == "list" && first != null
    val glass = layout == "deck"
    Box(Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = pagePadding(palette, floating),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                if (glass) {
                    GlassHeader(today, palette, controller.topics, open) { showManage = true }
                } else {
                    RecordHeader(date, palette, if (first == null || floating) null else ({ open(first) }))
                }
            }

            controller.yesterdayPrompt?.let { prompt ->
                item {
                    Surface(
                        shape = RoundedCornerShape(palette.style.cardRadius),
                        color = palette.warmBg,
                        border = BorderStroke(1.dp, palette.warmBorder),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier.padding(13.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text("昨天未记「${prompt.topic.name}」", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = palette.warmText)
                            }
                            Spacer(Modifier.width(8.dp))
                            Surface(
                                shape = RoundedCornerShape(palette.style.controlRadius),
                                color = palette.warmText,
                                modifier = Modifier.clickable { quickBackfill = true; quickTopic = prompt.topic },
                            ) {
                                Text("补记昨天", color = palette.onAccent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 11.dp, vertical = 6.dp))
                            }
                            Spacer(Modifier.width(6.dp))
                            Text("无事", fontSize = 12.sp, color = palette.warmText, modifier = Modifier.clickable { controller.dismissYesterday() }.padding(4.dp))
                        }
                    }
                }
            }

            item {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("常用事件", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                    Text("管理", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = palette.accentText, modifier = Modifier.clickable { showManage = true })
                }
            }

            item {
                if (controller.topics.isEmpty()) {
                    JiCard(palette) {
                        Column(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text("还没有常用事件", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                            Button(
                                onClick = { showManage = true },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                            ) {
                                Text("＋ 新建第一个事件", fontSize = 13.sp)
                            }
                        }
                    }
                } else {
                    TopicActions(controller.topics, controller.monthCounts, palette, open)
                }
            }

            if (controller.allEntries.isNotEmpty()) {
                item {
                    Row(modifier = Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("最近记录", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                        Text("${minOf(80, controller.allEntries.size)} 条", fontSize = 12.sp, color = palette.textSecondary)
                    }
                }
                items(controller.allEntries.take(80), key = { it.entry.id }) { item ->
                    val weather = MergedWeatherView.merge(item.contexts)
                    val sev = item.entry.severity.coerceIn(1, 5)
                    val isEnriching = controller.enrichingIds.contains(item.entry.id)
                    val timeText = remember(item.entry.occurredAt) {
                        val zdt = Instant.ofEpochMilli(item.entry.occurredAt).atZone(ZoneId.systemDefault())
                        val hm = zdt.format(DateTimeFormatter.ofPattern("HH:mm"))
                        val d = zdt.toLocalDate()
                        val nowD = LocalDate.now()
                        when (d) {
                            nowD -> "今天 $hm"
                            nowD.minusDays(1) -> "昨天 $hm"
                            else -> "${d.monthValue}月${d.dayOfMonth}日 $hm"
                        }
                    }

                    Column(Modifier.fillMaxWidth().clickable { editingEntry = item }) {
                        HorizontalDivider(modifier = Modifier.padding(bottom = 12.dp),
                            color = if (glass) palette.textPrimary.copy(alpha = 0.1f) else palette.borderSubtle)
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                                if ((item.topic?.severityScale ?: 5) > 1) {
                                    Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(palette.sev[sev]))
                                }
                                TopicIconView(item.topic?.icon, 16.dp)
                                Text(item.topic?.name ?: "事件", Modifier.weight(1f, fill = false),
                                    fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = palette.textPrimary,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                                if ((item.topic?.severityScale ?: 5) > 1) {
                                    val scale = item.topic?.severityScale ?: 5
                                    val customLbls = controller.topicSeverityLabels[item.entry.topicId]
                                    Text("${sev}级·${severityLabel(sev, scale, customLbls)}", fontSize = 11.sp, color = palette.textSecondary)
                                }
                                if (item.entry.isBackfill) {
                                    Text("补记", fontSize = 11.sp, color = palette.warmText)
                                }
                            }
                            Text(timeText, fontSize = 11.sp, color = palette.textTertiary)
                        }
                        if (item.entry.tags.isNotEmpty()) {
                            Spacer(Modifier.height(6.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                                item.entry.tags.forEach { tag ->
                                    Text(tag, fontSize = 11.sp, color = palette.textSecondary)
                                }
                            }
                        }
                        if (item.entry.note.isNotEmpty()) {
                            Spacer(Modifier.height(5.dp))
                            Text(item.entry.note, fontSize = 13.sp, color = palette.textSecondary)
                        }
                        Spacer(Modifier.height(6.dp))
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            if (weather != null) {
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                                    listOfNotNull(
                                        weather.locationLabel,
                                        weather.weatherText,
                                        weather.temperatureC?.let { "${it}°C" },
                                        weather.humidityPct?.let { "湿度 ${it.roundToInt()}%" },
                                        weather.tempDelta24hC?.let { "温差 ${it}°C" },
                                        weather.pm25?.let { "PM2.5 ${it.roundToInt()}" },
                                        weather.pressureDelta24hHpa?.takeIf { kotlin.math.abs(it) >= 4.0 }?.let {
                                            "气压 ${if (it > 0) "+" else ""}${it}hPa"
                                        },
                                        weather.allergyCategory?.let { "过敏 $it" },
                                        weather.pm10?.takeIf { it > 80.0 }?.let { "PM10 ${it.roundToInt()}" },
                                        weather.dust?.takeIf { it >= 50.0 }?.let { "扬沙 ${it.roundToInt()}" },
                                        weather.uvIndex?.takeIf { it >= 5.0 }?.let { "紫外线 ${String.format(java.util.Locale.US, "%.1f", it)}" },
                                        weather.sleepHours?.let { "睡眠 ${String.format(java.util.Locale.US, "%.1f", it)}h" },
                                        weather.steps?.let { "步数 $it" },
                                        weather.restingHr?.let { "心率 $it" },
                                    ).forEach { chip ->
                                        Text(chip, fontSize = 11.sp, color = palette.textSecondary)
                                    }
                                }
                            } else {
                                if (isEnriching) {
                                    Text("正在获取天气…", fontSize = 12.sp, color = palette.textSecondary)
                                } else {
                                    Text(
                                        "补充天气",
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = palette.accentText,
                                        modifier = Modifier.clickable { controller.triggerEnrichment(item.entry.id) }.padding(vertical = 4.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        if (floating) {
            FloatingActionButton(
                onClick = { open(first) },
                modifier = Modifier.align(Alignment.BottomEnd).padding(18.dp),
                shape = CircleShape,
                containerColor = palette.fab,
                contentColor = palette.onFab,
                elevation = FloatingActionButtonDefaults.elevation(defaultElevation = 6.dp),
            ) {
                Text("＋", fontSize = 26.sp, modifier = Modifier.semantics { contentDescription = "记一笔" })
            }
        }
    }

    quickTopic?.let { topic ->
        QuickRecordDialog(topic, controller.topicSeverityLabels[topic.id], quickBackfill, palette, onDismiss = { quickTopic = null }) { ms, isBf, sev, tags, note ->
            controller.recordEvent(topic.id, ms, isBf, sev, tags, note)
            quickTopic = null
        }
    }

    editingEntry?.let { item ->
        EntryDetailDialog(item, palette, onDismiss = { editingEntry = null },
            onSave = { occurredAt, sev, tags, note, refetch ->
                controller.updateEntry(item.entry, occurredAt, sev, tags, note, refetch)
                editingEntry = null
            },
            onRefetch = { controller.triggerEnrichment(item.entry.id) },
            onDelete = { controller.deleteEntry(item.entry.id); editingEntry = null },
        )
    }

    if (showManage) {
        TopicManageDialog(controller, palette, onDismiss = { showManage = false })
    }
}

@Composable
private fun GlassHeader(
    date: LocalDate,
    palette: JiPalette,
    topics: List<EventTopic>,
    open: (EventTopic) -> Unit,
    manage: () -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("${date.monthValue}月${date.dayOfMonth}日", color = palette.textPrimary,
                fontSize = 34.sp, fontWeight = FontWeight.Light)
            Text(date.format(DateTimeFormatter.ofPattern("EEEE", java.util.Locale.CHINA)),
                fontSize = 14.sp, color = palette.textSecondary)
        }
        Box {
            GlassButton(palette, onClick = { if (topics.isEmpty()) manage() else expanded = true }) {
                Text("＋", color = palette.accentText, fontSize = 28.sp,
                    modifier = Modifier.semantics { contentDescription = "记一笔" })
            }
            DropdownMenu(
                expanded = expanded,
                onDismissRequest = { expanded = false },
                shape = RoundedCornerShape(24.dp),
                containerColor = palette.bgSurface.copy(alpha = if (palette.isDark) 0.90f else 0.88f),
                border = BorderStroke(1.dp, Color.White.copy(alpha = if (palette.isDark) 0.22f else 0.78f)),
                modifier = Modifier.width(198.dp).heightIn(max = 340.dp),
            ) {
                topics.forEach { topic ->
                    DropdownMenuItem(
                        leadingIcon = { TopicIconView(topic.icon, 22.dp) },
                        text = { Text(topic.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        onClick = { expanded = false; open(topic) },
                    )
                }
                HorizontalDivider(color = palette.borderSubtle)
                DropdownMenuItem(text = { Text("管理事件", color = palette.accentText) },
                    onClick = { expanded = false; manage() })
            }
        }
    }
}

@Composable
private fun RecordHeader(date: String, palette: JiPalette, quick: (() -> Unit)?) {
    val layout = palette.style.topicLayout
    val tonal = layout == "wrap"
    val header = if (tonal) {
        Modifier.background(palette.bgSurface, RoundedCornerShape(28.dp)).padding(20.dp)
    } else Modifier
    Row(
        modifier = Modifier.fillMaxWidth().then(header),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            when (layout) {
                "list" -> Text(date, fontSize = 20.sp, color = palette.textPrimary)
                "mosaic" -> Text(date, fontSize = 26.sp, color = palette.textPrimary, fontWeight = FontWeight.Light)
                else -> {
                    Text(date, fontSize = 12.sp, color = palette.textSecondary)
                    Text("记录", fontSize = if (tonal) 36.sp else 28.sp, fontWeight = if (tonal) FontWeight.Normal else FontWeight.Bold,
                        color = palette.textPrimary)
                }
            }
        }
        if (quick != null) {
            when (palette.style.id) {
                "material2" -> Surface(
                    onClick = quick,
                    shape = CircleShape,
                    color = palette.bgSurface,
                    shadowElevation = 3.dp,
                    border = BorderStroke(0.8.dp, palette.borderSubtle),
                ) {
                    Text(
                        "＋ 记一笔",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = palette.accent,
                        maxLines = 1,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 9.dp),
                    )
                }
                "material3" -> Surface(
                    onClick = quick,
                    shape = RoundedCornerShape(16.dp),
                    color = palette.fab,
                    shadowElevation = 3.dp,
                ) {
                    Text(
                        "＋ 记一笔",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = palette.onFab,
                        maxLines = 1,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                    )
                }
                else -> Button(
                    onClick = quick,
                    shape = RoundedCornerShape(palette.style.controlRadius),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                ) {
                    Text("＋ 记一笔", fontSize = 13.sp, maxLines = 1)
                }
            }
        }
    }
}

private fun pagePadding(palette: JiPalette, floating: Boolean = false): PaddingValues {
    val extra = floating || palette.style.id == "glass"
    return PaddingValues(start = 16.dp, top = 16.dp, end = 16.dp, bottom = if (extra) 104.dp else 16.dp)
}

@Composable
private fun QuickRecordDialog(
    topic: EventTopic,
    customLabels: List<String>?,
    initialBackfill: Boolean,
    palette: JiPalette,
    onDismiss: () -> Unit,
    onSave: (Long, Boolean, Int, List<String>, String) -> Unit,
) {
    val context = LocalContext.current
    val zone = remember { ZoneId.systemDefault() }
    var preset by remember { mutableStateOf(if (initialBackfill) "yesterday" else "now") }
    var customDate by remember { mutableStateOf(LocalDate.now(zone).minusDays(1)) }
    var customHour by remember { mutableStateOf(9) }
    var customMinute by remember { mutableStateOf(0) }
    var severity by remember { mutableStateOf(if (topic.severityScale <= 1) 1 else (topic.severityScale + 1) / 2) }
    var tags by remember { mutableStateOf(setOf<String>()) }
    var customTagInput by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    val selectableTags = remember(topic.quickTags, tags) { (topic.quickTags + tags).distinct() }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgSurface,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                TopicIconView(topic.icon, 20.dp)
                Text(topic.name, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.verticalScroll(rememberScrollState())) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    listOf("now" to "刚刚", "morning" to "今早", "yesterday" to "昨天", "custom" to "指定日期").forEach { (k, label) ->
                        PillChip(label, preset == k, palette) { preset = k }
                    }
                }
                if (preset == "custom") {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        OutlinedButton(
                            onClick = {
                                DatePickerDialog(
                                    context,
                                    { _, y, m, d -> customDate = LocalDate.of(y, m + 1, d) },
                                    customDate.year,
                                    customDate.monthValue - 1,
                                    customDate.dayOfMonth,
                                ).show()
                            },
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        ) { Text(customDate.toString(), fontSize = 12.sp) }
                        OutlinedButton(
                            onClick = {
                                TimePickerDialog(
                                    context,
                                    { _, h, min -> customHour = h; customMinute = min },
                                    customHour,
                                    customMinute,
                                    true,
                                ).show()
                            },
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Text(
                                "${customHour.toString().padStart(2, '0')}:${customMinute.toString().padStart(2, '0')}",
                                fontSize = 12.sp,
                            )
                        }
                    }
                }
                if (topic.severityScale > 1) {
                    Text("程度：${severity}级 · ${severityLabel(severity, topic.severityScale, customLabels)}", fontSize = 12.sp, color = palette.textSecondary)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        (1..topic.severityScale).forEach { lv ->
                            PillChip("$lv·${severityLabel(lv, topic.severityScale, customLabels)}", severity == lv, palette) { severity = lv }
                        }
                    }
                }
                if (selectableTags.isNotEmpty()) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        selectableTags.forEach { t ->
                            PillChip(t, tags.contains(t), palette) {
                                tags = if (tags.contains(t)) tags - t else tags + t
                            }
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = customTagInput,
                        onValueChange = { customTagInput = it },
                        placeholder = { Text("补充临时标签", fontSize = 12.sp) },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = {
                        val t = customTagInput.trim()
                        if (t.isNotEmpty()) { tags = tags + t; customTagInput = "" }
                    }) { Text("添加") }
                }
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it },
                    placeholder = { Text("备注（可参与 AI 规律分析）", fontSize = 12.sp) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val now = System.currentTimeMillis()
                    val ms = when (preset) {
                        "morning" -> LocalDate.now(zone).atTime(8, 30).atZone(zone).toInstant().toEpochMilli()
                        "yesterday" -> LocalDate.now(zone).minusDays(1).atTime(9, 0).atZone(zone).toInstant().toEpochMilli()
                        "custom" -> customDate.atTime(customHour, customMinute).atZone(zone).toInstant().toEpochMilli()
                        else -> now
                    }
                    val isBf = preset == "yesterday" || preset == "custom"
                    onSave(ms, isBf, if (topic.severityScale <= 1) 1 else severity, tags.toList(), note)
                },
                colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
            ) { Text("保存") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}

@Composable
private fun EntryDetailDialog(
    item: EntryWithContext,
    palette: JiPalette,
    onDismiss: () -> Unit,
    onSave: (Long, Int, List<String>, String, Boolean) -> Unit,
    onRefetch: () -> Unit,
    onDelete: () -> Unit,
) {
    val context = LocalContext.current
    val zone = remember { ZoneId.systemDefault() }
    val initZdt = remember(item.entry.occurredAt) { Instant.ofEpochMilli(item.entry.occurredAt).atZone(zone) }
    var editDate by remember(item.entry.id) { mutableStateOf(initZdt.toLocalDate()) }
    var editHour by remember(item.entry.id) { mutableStateOf(initZdt.hour) }
    var editMinute by remember(item.entry.id) { mutableStateOf(initZdt.minute) }
    var severity by remember { mutableStateOf(item.entry.severity) }
    var tags by remember { mutableStateOf(item.entry.tags.toSet()) }
    var note by remember { mutableStateOf(item.entry.note) }
    var confirmDelete by remember { mutableStateOf(false) }
    val allTags = remember(item.topic, item.entry.tags) {
        ((item.topic?.quickTags ?: emptyList()) + item.entry.tags).distinct()
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgSurface,
        title = { Text("编辑记录", fontSize = 17.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.verticalScroll(rememberScrollState())) {
                Text("发生时间", fontSize = 12.sp, color = palette.textTertiary)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedButton(
                        onClick = {
                            DatePickerDialog(
                                context,
                                { _, y, m, d -> editDate = LocalDate.of(y, m + 1, d) },
                                editDate.year,
                                editDate.monthValue - 1,
                                editDate.dayOfMonth,
                            ).show()
                        },
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    ) { Text(editDate.toString(), fontSize = 12.sp) }
                    OutlinedButton(
                        onClick = {
                            TimePickerDialog(
                                context,
                                { _, h, min -> editHour = h; editMinute = min },
                                editHour,
                                editMinute,
                                true,
                            ).show()
                        },
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    ) {
                        Text(
                            "${editHour.toString().padStart(2, '0')}:${editMinute.toString().padStart(2, '0')}",
                            fontSize = 12.sp,
                        )
                    }
                }
                val scale = maxOf(1, item.topic?.severityScale ?: 5)
                if (scale > 1) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        (1..scale).forEach { lv -> PillChip("${lv}级", severity == lv, palette) { severity = lv } }
                    }
                }
                if (allTags.isNotEmpty()) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        allTags.forEach { tg ->
                            PillChip(tg, tags.contains(tg), palette) {
                                tags = if (tags.contains(tg)) tags - tg else tags + tg
                            }
                        }
                    }
                }
                OutlinedTextField(value = note, onValueChange = { note = it }, label = { Text("备注") }, modifier = Modifier.fillMaxWidth())
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = onRefetch) { Text("重拉天气", fontSize = 12.sp) }
                    OutlinedButton(
                        onClick = { if (!confirmDelete) confirmDelete = true else onDelete() },
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = palette.danger),
                    ) { Text(if (confirmDelete) "确认删除" else "删除", fontSize = 12.sp) }
                }
            }
        },
        confirmButton = {
            Button(onClick = {
                val newMs = editDate.atTime(editHour, editMinute).atZone(zone).toInstant().toEpochMilli()
                val dateChanged = editDate != initZdt.toLocalDate()
                onSave(newMs, severity, tags.toList(), note, dateChanged)
            }) { Text("保存") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("关闭") } },
    )
}

@Composable
private fun TopicManageDialog(controller: JiAppController, palette: JiPalette, onDismiss: () -> Unit) {
    val context = LocalContext.current
    var editingTopic by remember { mutableStateOf<EventTopic?>(null) }
    var isEditing by remember { mutableStateOf(false) }
    var confirmDeleteId by remember { mutableStateOf<String?>(null) }

    var name by remember { mutableStateOf("") }
    var icon by remember { mutableStateOf("🌿") }
    var customIconText by remember { mutableStateOf("") }
    var quantified by remember { mutableStateOf(false) }
    var scale by remember { mutableStateOf(3) }
    var levelLabels by remember { mutableStateOf(defaultSeverityLabels(3)) }
    var tags by remember { mutableStateOf<List<String>>(emptyList()) }
    var newTagText by remember { mutableStateOf("") }

    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            compressImageUriToDataUri(context, uri)?.let { dataUri ->
                icon = dataUri
                customIconText = ""
            }
        }
    }

    fun openEditor(existing: EventTopic?) {
        editingTopic = existing
        isEditing = true
        confirmDeleteId = null
        newTagText = ""
        if (existing == null) {
            name = ""; icon = "🌿"; customIconText = ""
            quantified = false; scale = 3
            levelLabels = defaultSeverityLabels(3)
            tags = emptyList()
        } else {
            name = existing.name
            icon = existing.icon
            customIconText = if (existing.icon.startsWith("data:image/")) "" else existing.icon
            quantified = existing.severityScale > 1
            scale = if (quantified) existing.severityScale else 3
            val saved = controller.topicSeverityLabels[existing.id]
            val defs = defaultSeverityLabels(scale)
            levelLabels = (0 until scale).map { idx ->
                saved?.getOrNull(idx)?.takeIf { it.isNotBlank() } ?: defs.getOrElse(idx) { "${idx + 1}级" }
            }
            tags = existing.quickTags
        }
    }

    val presetIcons = listOf("🌬️", "☁️", "☕", "🌙", "😴", "🏃", "💊", "🌿", "🌧️", "✦")

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgSurface,
        title = { Text(if (!isEditing) "管理事件" else if (editingTopic == null) "新增事件" else "编辑事件", fontSize = 17.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.verticalScroll(rememberScrollState())) {
                if (!isEditing) {
                    controller.allTopics.forEach { t ->
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.weight(1f)) {
                                TopicIconView(t.icon, 18.dp)
                                Column {
                                    Text(t.name, fontSize = 13.sp, color = if (t.isArchived) palette.textTertiary else palette.textPrimary)
                                    Text("${if (t.severityScale <= 1) "不量化" else "${t.severityScale}级"} · ${t.quickTags.size}标签", fontSize = 10.sp, color = palette.textTertiary)
                                }
                            }
                            if (t.isArchived) {
                                TextButton(onClick = { controller.setTopicArchived(t, false) }, contentPadding = PaddingValues(horizontal = 6.dp)) { Text("恢复", fontSize = 11.sp) }
                            } else {
                                TextButton(onClick = { openEditor(t) }, contentPadding = PaddingValues(horizontal = 6.dp)) { Text("编辑", fontSize = 11.sp) }
                                if (controller.topics.size > 1) {
                                    TextButton(onClick = { controller.setTopicArchived(t, true) }, contentPadding = PaddingValues(horizontal = 6.dp)) { Text("归档", fontSize = 11.sp) }
                                }
                            }
                            if (t.isArchived || controller.topics.size > 1) {
                                TextButton(
                                    onClick = {
                                        if (confirmDeleteId != t.id) confirmDeleteId = t.id
                                        else { controller.deleteTopic(t.id); confirmDeleteId = null }
                                    },
                                    contentPadding = PaddingValues(horizontal = 6.dp),
                                ) { Text(if (confirmDeleteId == t.id) "确认删" else "删除", fontSize = 11.sp, color = palette.danger) }
                            }
                        }
                    }
                    OutlinedButton(onClick = { openEditor(null) }, modifier = Modifier.fillMaxWidth()) { Text("＋ 新增事件") }
                } else {
                    OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("名称") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Box(modifier = Modifier.size(34.dp).clip(RoundedCornerShape(8.dp)).background(palette.bgSubtle), contentAlignment = Alignment.Center) {
                            TopicIconView(icon, 22.dp)
                        }
                        OutlinedTextField(
                            value = customIconText,
                            onValueChange = {
                                customIconText = it
                                if (it.trim().isNotEmpty()) icon = it.trim().take(2)
                            },
                            placeholder = { Text("自定义Emoji", fontSize = 11.sp) },
                            singleLine = true,
                            modifier = Modifier.weight(1f),
                        )
                        OutlinedButton(onClick = { imagePicker.launch("image/*") }, contentPadding = PaddingValues(horizontal = 10.dp)) { Text("选图", fontSize = 11.sp) }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        presetIcons.forEach { ch ->
                            PillChip(ch, icon == ch, palette) { icon = ch; customIconText = ch }
                        }
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Column {
                            Text("量化记录程度", fontSize = 13.sp, color = palette.textPrimary)
                            Text(if (quantified) "按分级打分记录" else "仅记录发生，不打分", fontSize = 10.sp, color = palette.textTertiary)
                        }
                        Switch(checked = quantified, onCheckedChange = { quantified = it })
                    }
                    if (quantified) {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf(2, 3, 4, 5).forEach { v ->
                                PillChip("${v}级", scale == v, palette) {
                                    scale = v
                                    levelLabels = defaultSeverityLabels(v)
                                }
                            }
                        }
                        levelLabels.take(scale).forEachIndexed { idx, lbl ->
                            OutlinedTextField(
                                value = lbl,
                                onValueChange = { nv ->
                                    levelLabels = levelLabels.toMutableList().also { list ->
                                        while (list.size <= idx) list.add("")
                                        list[idx] = nv
                                    }
                                },
                                label = { Text("${idx + 1} 级名称", fontSize = 11.sp) },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                    Text("常用标签（点击删除）", fontSize = 11.sp, color = palette.textTertiary)
                    if (tags.isNotEmpty()) {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                            tags.forEach { t ->
                                PillChip("$t ✕", true, palette) { tags = tags.filterNot { it == t } }
                            }
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        OutlinedTextField(value = newTagText, onValueChange = { newTagText = it }, placeholder = { Text("输入新标签", fontSize = 12.sp) }, singleLine = true, modifier = Modifier.weight(1f))
                        TextButton(onClick = {
                            val parts = newTagText.split(',', '，', '、').map { it.trim() }.filter { it.isNotEmpty() }
                            if (parts.isNotEmpty()) { tags = (tags + parts).distinct(); newTagText = "" }
                        }) { Text("添加") }
                    }
                }
            }
        },
        confirmButton = {
            if (isEditing) {
                Button(
                    enabled = name.isNotBlank(),
                    onClick = {
                        val finalScale = if (quantified) scale else 1
                        val finalLabels = if (quantified) levelLabels.take(scale) else emptyList()
                        val existing = editingTopic
                        if (existing == null) controller.createTopic(name, icon, finalScale, tags, finalLabels)
                        else controller.updateTopic(existing, name, icon, finalScale, tags, finalLabels)
                        isEditing = false
                    },
                ) { Text("保存") }
            } else {
                Button(onClick = onDismiss) { Text("完成") }
            }
        },
        dismissButton = {
            TextButton(onClick = { if (isEditing) isEditing = false else onDismiss() }) { Text(if (isEditing) "返回" else "关闭") }
        },
    )
}

// MARK: - 2. Review Screen

@Composable
fun ReviewScreen(controller: JiAppController, palette: JiPalette) {
    val today = remember { LocalDate.now() }
    var selectedTopicId by remember { mutableStateOf<String?>(null) }
    var period by remember { mutableStateOf("month") }
    var year by remember { mutableStateOf(today.year) }
    var month by remember { mutableStateOf(today.monthValue) }
    var quarter by remember { mutableStateOf(((today.monthValue - 1) / 3) + 1) }
    var selectedHmKey by remember { mutableStateOf<String?>(null) }

    val activeTopic = controller.topics.firstOrNull { it.id == selectedTopicId } ?: controller.topics.firstOrNull()
    val topicEntries = remember(controller.allEntries, activeTopic) {
        activeTopic?.let { t -> controller.allEntries.filter { it.entry.topicId == t.id } } ?: emptyList()
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = pagePadding(palette),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item { Text("回顾", fontSize = 26.sp, fontWeight = FontWeight.Bold, color = palette.textPrimary) }

        item {
            TopicFilters(controller.topics, activeTopic?.id, palette) { selectedTopicId = it }
        }

        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("month" to "月度", "quarter" to "季度", "year" to "年度").forEach { (k, l) ->
                    PillChip(l, period == k, palette) { period = k }
                }
            }
        }

        if (period == "month") {
            val summary = JiAnalytics.buildMonthSummary(topicEntries, year, month)
            val ym = YearMonth.of(year, month)
            val blanks = ym.atDay(1).dayOfWeek.value - 1
            item {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { val prev = ym.minusMonths(1); year = prev.year; month = prev.monthValue }) { Text("‹ 上月") }
                    Text("$year 年 $month 月", fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                    TextButton(onClick = { val next = ym.plusMonths(1); year = next.year; month = next.monthValue }) { Text("下月 ›") }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMini(palette, "本月次数", "${summary.totalCount}", "较上月 ${if (summary.deltaFromPrev >= 0) "+${summary.deltaFromPrev}" else "${summary.deltaFromPrev}"}", Modifier.weight(1f))
                    KpiMini(palette, "平均程度", summary.avgSeverity?.toString() ?: "—", "1–${activeTopic?.severityScale ?: 5} 级", Modifier.weight(1f))
                    KpiMini(palette, "最长平稳", "${summary.longestClearStreakDays} 天", "连续无记录", Modifier.weight(1f))
                }
            }
            item {
                JiCard(palette) {
                    val cells = List(blanks) { 0 } + (1..ym.lengthOfMonth()).toList()
                    cells.chunked(7).forEach { week ->
                        Row(modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            for (i in 0 until 7) {
                                val d = week.getOrNull(i) ?: 0
                                if (d == 0) {
                                    Spacer(Modifier.weight(1f).height(34.dp))
                                } else {
                                    val sev = (summary.dailyMaxSeverity[d] ?: 0).coerceIn(0, 5)
                                    Box(
                                        modifier = Modifier.weight(1f).height(34.dp).clip(RoundedCornerShape(8.dp)).background(palette.sev[sev]),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text("$d", fontSize = 12.sp, color = if (sev >= 4) Color.White else palette.textPrimary)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        } else if (period == "quarter") {
            val summary = JiAnalytics.buildQuarterSummary(topicEntries, year, quarter)
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    (1..4).forEach { q -> PillChip("Q$q", quarter == q, palette) { quarter = q } }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMini(palette, "本季次数", "${summary.totalCount}", summary.deltaPct?.let { "较上季 ${if (it >= 0) "+$it%" else "$it%"}" } ?: "暂无环比", Modifier.weight(1f))
                    KpiMini(palette, "高发时段", summary.peakTimeLabel ?: "—", "平均 ${summary.avgSeverity ?: "—"} 级", Modifier.weight(1f))
                    KpiMini(palette, "平均湿度", summary.avgHumidityPct?.let { "${it.roundToInt()}%" } ?: "—", "发作日均值", Modifier.weight(1f))
                }
            }
            item {
                JiCard(palette) {
                    Text("各月分布", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                    Spacer(Modifier.height(10.dp))
                    val maxQVal = maxOf(1, summary.months.maxOfOrNull { it.count } ?: 1)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.Bottom,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        summary.months.forEach { m ->
                            val barHeightDp = if (m.count > 0) maxOf(8f, (m.count.toFloat() / maxQVal) * 84f).dp else 3.dp
                            Column(
                                modifier = Modifier.weight(1f),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Text(
                                    text = if (m.count > 0) "${m.count}" else "",
                                    fontSize = 10.sp,
                                    color = palette.textSecondary,
                                    maxLines = 1,
                                    softWrap = false,
                                    modifier = Modifier.height(14.dp),
                                )
                                Box(
                                    modifier = Modifier.fillMaxWidth().height(84.dp),
                                    contentAlignment = Alignment.BottomCenter,
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth(0.55f)
                                            .height(barHeightDp)
                                            .clip(RoundedCornerShape(topStart = if (m.count > 0) 6.dp else 2.dp, topEnd = if (m.count > 0) 6.dp else 2.dp))
                                            .background(if (m.count > 0) palette.accent else palette.bgSubtle),
                                    )
                                }
                                Text(
                                    text = m.label,
                                    fontSize = 11.sp,
                                    color = palette.textTertiary,
                                    maxLines = 1,
                                    softWrap = false,
                                )
                            }
                        }
                    }
                }
            }
            item {
                JiCard(palette) {
                    Text("时段分布", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                    Spacer(Modifier.height(8.dp))
                    summary.timeOfDayBuckets.forEach { b ->
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 4.dp)) {
                            Text(b.label, fontSize = 12.sp, color = palette.textSecondary, modifier = Modifier.width(82.dp))
                            LinearProgressIndicator(progress = { b.share.toFloat() }, modifier = Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(99.dp)), color = palette.accent, trackColor = palette.bgSubtle)
                            Text("${b.count} 次", fontSize = 12.sp, color = palette.textSecondary, modifier = Modifier.width(46.dp))
                        }
                    }
                }
            }
        } else {
            val summary = JiAnalytics.buildYearSummary(topicEntries, year)
            item {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { year -= 1 }) { Text("‹ ${year - 1}") }
                    Text("$year 年", fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                    TextButton(onClick = { year += 1 }) { Text("${year + 1} ›") }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    KpiMini(palette, "全年次数", "${summary.totalCount}", "覆盖 ${summary.activeDaysCount} 天", Modifier.weight(1f))
                    KpiMini(palette, "峰值月份", summary.peakMonth?.let { "${it.first} 月" } ?: "—", summary.peakMonth?.let { "${it.second} 次" } ?: "暂无", Modifier.weight(1f))
                    KpiMini(palette, "最长平稳", "${summary.longestClearStreakDays} 天", "连续无记录", Modifier.weight(1f))
                }
            }
            item {
                val selectedCell = summary.heatmapDays.firstOrNull { it.dateKey == selectedHmKey }
                val weeks = remember(summary.heatmapDays) { summary.heatmapDays.chunked(7) }
                JiCard(palette) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("全年热力图", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                        Text(
                            selectedCell?.let { "${it.label} · ${it.count}次" } ?: "点选方格查看当日",
                            fontSize = 11.sp,
                            color = palette.textTertiary,
                        )
                    }
                    Spacer(Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        weeks.forEach { week ->
                            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                week.forEach { cell ->
                                    val sev = cell.maxSeverity.coerceIn(0, 5)
                                    val selected = selectedHmKey == cell.dateKey
                                    Box(
                                        modifier = Modifier
                                            .size(11.dp)
                                            .clip(RoundedCornerShape(2.5.dp))
                                            .background(palette.sev[sev])
                                            .border(
                                                width = if (selected) 1.dp else 0.dp,
                                                color = if (selected) palette.textPrimary else Color.Transparent,
                                                shape = RoundedCornerShape(2.5.dp),
                                            )
                                            .clickable { selectedHmKey = cell.dateKey },
                                    )
                                }
                            }
                        }
                    }
                }
            }
            item {
                JiCard(palette) {
                    Text("12 个月趋势", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                    Spacer(Modifier.height(10.dp))
                    val maxVal = maxOf(1, summary.monthlyCounts.maxOfOrNull { it.count } ?: 1)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.Bottom,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        summary.monthlyCounts.forEach { m ->
                            val barHeightDp = if (m.count > 0) maxOf(8f, (m.count.toFloat() / maxVal) * 84f).dp else 3.dp
                            Column(
                                modifier = Modifier.weight(1f),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(3.dp),
                            ) {
                                Text(
                                    text = if (m.count > 0) "${m.count}" else "",
                                    fontSize = 9.sp,
                                    color = palette.textSecondary,
                                    maxLines = 1,
                                    softWrap = false,
                                    modifier = Modifier.height(14.dp),
                                )
                                Box(
                                    modifier = Modifier.fillMaxWidth().height(84.dp),
                                    contentAlignment = Alignment.BottomCenter,
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(barHeightDp)
                                            .clip(RoundedCornerShape(topStart = if (m.count > 0) 4.dp else 1.5.dp, topEnd = if (m.count > 0) 4.dp else 1.5.dp))
                                            .background(if (m.count > 0) palette.accent else palette.bgSubtle),
                                    )
                                }
                                Text(
                                    text = "${m.month}",
                                    fontSize = 10.sp,
                                    color = palette.textTertiary,
                                    maxLines = 1,
                                    softWrap = false,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun KpiMini(palette: JiPalette, title: String, value: String, sub: String, modifier: Modifier = Modifier) {
    val styleId = palette.style.id
    if (styleId == "glass") {
        Column(
            modifier = modifier.glassSurface(palette, palette.style.cardRadius).padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(title, fontSize = 11.sp, color = palette.textTertiary, maxLines = 1)
            Text(value, fontSize = 19.sp, fontWeight = FontWeight.Bold, color = palette.textPrimary, maxLines = 1)
            Text(sub, fontSize = 11.sp, color = palette.accentText, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        return
    }
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(palette.style.cardRadius),
        color = palette.bgSurface,
        shadowElevation = palette.style.elevation,
        border = if (styleId == "material1" || styleId == "material3") null else BorderStroke(0.9.dp, palette.borderSubtle),
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, fontSize = 11.sp, color = palette.textTertiary, maxLines = 1)
            Text(value, fontSize = 19.sp, fontWeight = FontWeight.Bold, color = palette.textPrimary, maxLines = 1)
            Text(sub, fontSize = 11.sp, color = palette.accentText, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

// MARK: - 3. Insights Screen

@Composable
fun InsightsScreen(controller: JiAppController, palette: JiPalette) {
    val context = LocalContext.current
    val zone = remember { ZoneId.systemDefault() }
    var selectedTopicId by remember { mutableStateOf<String?>(null) }
    var selectedReportId by remember { mutableStateOf<String?>(null) }
    var periodType by remember { mutableStateOf("year") }
    var compareMode by remember { mutableStateOf("none") } // none | mom | yoy
    var includeNotes by remember { mutableStateOf(true) }
    var showDigest by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    var generating by remember { mutableStateOf(false) }
    var streamingText by remember { mutableStateOf("") }
    var isThinking by remember { mutableStateOf(false) }

    val activeTopic = controller.topics.firstOrNull { it.id == selectedTopicId } ?: controller.topics.firstOrNull()
    val today = remember { LocalDate.now(zone) }
    val effectiveCompareMode = if (periodType == "year" && compareMode == "mom") "yoy" else compareMode

    data class PeriodSlice(
        val periodKey: String,
        val entries: List<EntryWithContext>,
        val prevKey: String?,
        val compareLabel: String?,
        val prevEntries: List<EntryWithContext>,
    )

    val slice = remember(controller.allEntries, activeTopic, periodType, effectiveCompareMode) {
        fun filterRange(start: LocalDate, endExcl: LocalDate): List<EntryWithContext> {
            val sMs = start.atStartOfDay(zone).toInstant().toEpochMilli()
            val eMs = endExcl.atStartOfDay(zone).toInstant().toEpochMilli() - 1
            return activeTopic?.let { t ->
                controller.allEntries.filter { it.entry.topicId == t.id && it.entry.occurredAt in sMs..eMs }
            } ?: emptyList()
        }
        val y = today.year
        val m = today.monthValue
        val q = ((m - 1) / 3) + 1
        val (curKey, curStart, curEndExcl) = when (periodType) {
            "month" -> {
                val s = LocalDate.of(y, m, 1)
                Triple("${y}-${m.toString().padStart(2, '0')}", s, s.plusMonths(1))
            }
            "quarter" -> {
                val s = LocalDate.of(y, (q - 1) * 3 + 1, 1)
                Triple("${y}-Q${q}", s, s.plusMonths(3))
            }
            else -> {
                val s = LocalDate.of(y, 1, 1)
                Triple("$y", s, s.plusYears(1))
            }
        }
        val curEntries = filterRange(curStart, curEndExcl)
        if (effectiveCompareMode == "none") {
            PeriodSlice(curKey, curEntries, null, null, emptyList())
        } else {
            val (prevKey, prevStart, prevEndExcl, label) = when (periodType) {
                "month" -> if (effectiveCompareMode == "mom") {
                    val ps = curStart.minusMonths(1)
                    val pk = "${ps.year}-${ps.monthValue.toString().padStart(2, '0')}"
                    listOf(pk, ps, curStart, "环比（$curKey vs $pk）")
                } else {
                    val ps = curStart.minusYears(1)
                    val pk = "${ps.year}-${ps.monthValue.toString().padStart(2, '0')}"
                    listOf(pk, ps, ps.plusMonths(1), "同比（$curKey vs $pk）")
                }
                "quarter" -> if (effectiveCompareMode == "mom") {
                    val ps = curStart.minusMonths(3)
                    val pq = ((ps.monthValue - 1) / 3) + 1
                    val pk = "${ps.year}-Q${pq}"
                    listOf(pk, ps, curStart, "环比（$curKey vs $pk）")
                } else {
                    val ps = curStart.minusYears(1)
                    val pk = "${ps.year}-Q${q}"
                    listOf(pk, ps, ps.plusMonths(3), "同比（$curKey vs $pk）")
                }
                else -> {
                    val ps = curStart.minusYears(1)
                    val pk = "${ps.year}"
                    listOf(pk, ps, curStart, "同比（$curKey vs $pk）")
                }
            }
            PeriodSlice(
                curKey,
                curEntries,
                prevKey as String,
                label as String,
                filterRange(prevStart as LocalDate, prevEndExcl as LocalDate),
            )
        }
    }

    val periodKey = slice.periodKey
    val topicEntries = slice.entries
    val corr = remember(topicEntries, controller.baselines) { JiAnalytics.analyzeLocalCorrelations(topicEntries, controller.baselines) }
    val crossLinks = remember(activeTopic, controller.topics, controller.allEntries) {
        activeTopic?.let { JiAnalytics.analyzeCrossTopicLinks(it.id, controller.topics, controller.allEntries) } ?: emptyList()
    }
    val comparison = remember(activeTopic, slice, controller.baselines, crossLinks, includeNotes) {
        val t = activeTopic ?: return@remember null
        val pk = slice.prevKey ?: return@remember null
        val lbl = slice.compareLabel ?: return@remember null
        JiAnalytics.buildComparisonDigest(
            topicName = t.name,
            periodType = periodType,
            comparisonLabel = lbl,
            currentPeriodKey = slice.periodKey,
            currentEntries = slice.entries,
            previousPeriodKey = pk,
            previousEntries = slice.prevEntries,
            baselines = controller.baselines,
            crossLinks = crossLinks,
            includeNotes = includeNotes,
            quantified = t.severityScale > 1,
        )
    }
    val topicReports = activeTopic?.let { t -> controller.reports.filter { it.topicId == t.id } } ?: emptyList()
    val activeReport = topicReports.firstOrNull { it.id == selectedReportId } ?: topicReports.firstOrNull()

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = pagePadding(palette),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item { Text("规律", fontSize = 26.sp, fontWeight = FontWeight.Bold, color = palette.textPrimary) }

        notice?.let { msg ->
            item {
                Text(msg, fontSize = 12.sp, color = palette.accentText, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(palette.accentSoft).padding(10.dp))
            }
        }

        item {
            TopicFilters(controller.topics, activeTopic?.id, palette) { selectedTopicId = it }
        }

        item {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("month" to "本月", "quarter" to "本季", "year" to "全年").forEach { (k, label) ->
                    PillChip(label, periodType == k, palette) { periodType = k }
                }
            }
        }

        item {
            val modes = if (periodType == "year") {
                listOf("none" to "单周期", "yoy" to "对比去年")
            } else {
                listOf("none" to "单周期", "mom" to "环比对比", "yoy" to "同比对比")
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                modes.forEach { (k, label) ->
                    PillChip(label, effectiveCompareMode == k, palette) { compareMode = k }
                }
            }
        }

        comparison?.let { (cmpSummary, _) ->
            item {
                JiCard(palette) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text("双周期对比", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = palette.textPrimary)
                        Text(cmpSummary.comparisonLabel, fontSize = 11.sp, color = palette.accentText)
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        KpiMini(palette, "本期次数", "${cmpSummary.currentCount}", cmpSummary.currentPeriodKey, Modifier.weight(1f))
                        KpiMini(palette, "对比期", "${cmpSummary.previousCount}", cmpSummary.previousPeriodKey, Modifier.weight(1f))
                        val diffText = if (cmpSummary.entriesDiff >= 0) "+${cmpSummary.entriesDiff}" else "${cmpSummary.entriesDiff}"
                        val pctText = cmpSummary.entriesPct?.let { if (it >= 0) "+$it%" else "$it%" } ?: "上期无记录"
                        KpiMini(palette, "变化", diffText, pctText, Modifier.weight(1f))
                    }
                    if (cmpSummary.currentAvgSeverity != null && cmpSummary.previousAvgSeverity != null && cmpSummary.avgSeverityDiff != null) {
                        Spacer(Modifier.height(6.dp))
                        val d = cmpSummary.avgSeverityDiff
                        Text(
                            "平均程度：${cmpSummary.currentAvgSeverity} 级 vs ${cmpSummary.previousAvgSeverity} 级（${if (d >= 0) "+" else ""}$d）",
                            fontSize = 12.sp,
                            color = palette.textSecondary,
                        )
                    }
                    cmpSummary.factorChanges.take(3).forEach { fc ->
                        Spacer(Modifier.height(4.dp))
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(fc.label, fontSize = 12.sp, color = palette.textSecondary)
                            Text(
                                "${(fc.currentShare * 100).roundToInt()}% vs ${(fc.previousShare * 100).roundToInt()}%（${if (fc.diffPctPoints >= 0) "+" else ""}${fc.diffPctPoints}%）",
                                fontSize = 11.sp,
                                color = palette.textTertiary,
                            )
                        }
                    }
                }
            }
        }

        item {
            JiCard(palette) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("环境对照", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = palette.textPrimary)
                    TextButton(enabled = !controller.baselineSyncing, onClick = { controller.syncBaseline { notice = it } }) {
                        Text(if (controller.baselineSyncing) "同步中…" else "同步环境基线", fontSize = 12.sp)
                    }
                }
                Text("样本 ${corr.sampleCount} 条（含天气 ${corr.weatherCoveredCount} 条 · 基线 ${corr.baselineDaysCount} 天）", fontSize = 12.sp, color = palette.textTertiary)
                Spacer(Modifier.height(8.dp))
                corr.riskLifts.forEach { lift ->
                    Row(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Column {
                            Text(lift.label, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                            Text("发生率 ${(lift.exposedRate * 100).roundToInt()}% vs 平时 ${(lift.controlRate * 100).roundToInt()}%", fontSize = 11.sp, color = palette.textTertiary)
                        }
                        Text("${lift.relativeRisk ?: "—"}×", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = if (lift.highlight) palette.warmText else palette.textSecondary)
                    }
                }
                corr.factors.forEach { f ->
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 4.dp)) {
                        Text(f.label, fontSize = 12.sp, color = palette.textSecondary, modifier = Modifier.width(82.dp))
                        LinearProgressIndicator(progress = { f.share.toFloat() }, modifier = Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(99.dp)), color = if (f.highlight) palette.sev[4] else palette.accent, trackColor = palette.bgSubtle)
                        Text("${(f.share * 100).roundToInt()}%", fontSize = 12.sp, color = palette.textSecondary, modifier = Modifier.width(42.dp))
                    }
                }
            }
        }

        if (crossLinks.isNotEmpty()) {
            item {
                JiCard(palette) {
                    Text("关联事件", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = palette.textPrimary)
                    Spacer(Modifier.height(6.dp))
                    crossLinks.forEach { link ->
                        Row(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${link.sourceTopicName} → ${link.lagLabel}", fontSize = 13.sp, color = palette.textPrimary)
                            Text(link.relativeRisk?.let { "${it}×" } ?: "${(link.exposedRate * 100).roundToInt()}%", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = palette.warmText)
                        }
                    }
                }
            }
        }

        item {
            JiCard(palette) {
                val notedCount = topicEntries.count { it.entry.note.trim().isNotEmpty() }
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("AI 总结", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = palette.textPrimary)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        TextButton(onClick = { showDigest = !showDigest }) { Text(if (showDigest) "收起摘要" else "查看摘要", fontSize = 12.sp) }
                        Button(
                            enabled = !generating && activeTopic != null,
                            onClick = {
                                val t = activeTopic ?: return@Button
                                generating = true
                                streamingText = ""
                                isThinking = false
                                notice = null
                                val cmpPair = comparison
                                controller.generateAiReport(
                                    topic = t,
                                    periodType = periodType,
                                    periodKey = periodKey,
                                    entries = topicEntries,
                                    crossLinks = crossLinks,
                                    includeNotes = includeNotes,
                                    comparisonJson = cmpPair?.second,
                                    comparisonLabel = cmpPair?.first?.comparisonLabel,
                                    comparisonPeriodKey = cmpPair?.first?.let { "${it.currentPeriodKey} vs ${it.previousPeriodKey}" },
                                    onProgress = { partial, thinking ->
                                        isThinking = thinking
                                        if (partial.isNotEmpty()) streamingText = partial
                                    },
                                ) {
                                    generating = false
                                    isThinking = false
                                    streamingText = ""
                                    notice = it
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                            shape = RoundedCornerShape(palette.style.controlRadius),
                        ) {
                            Text(
                                if (generating) (if (isThinking) "思考中…" else "生成中…") else if (comparison != null) "生成对比总结" else "生成总结",
                                fontSize = 12.sp,
                            )
                        }
                    }
                }
                Spacer(Modifier.height(6.dp))
                Text(
                    if (corr.isSufficientSample) "当前 ${corr.sampleCount} 条，已达建议样本量"
                    else "建议累计 ${JiAnalytics.MIN_SAMPLE_FOR_INSIGHTS} 条以上规律更稳健（当前 ${corr.sampleCount} 条，可先试跑）",
                    fontSize = 12.sp,
                    color = palette.textSecondary,
                )
                Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                    Text("包含备注参与分析（$notedCount 条）", fontSize = 12.sp, color = palette.textSecondary)
                    Switch(checked = includeNotes, onCheckedChange = { includeNotes = it })
                }
                if (showDigest && activeTopic != null) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        comparison?.second ?: JiAnalytics.buildDigestJson(activeTopic.name, periodType, periodKey, topicEntries, controller.baselines, crossLinks, includeNotes, activeTopic.severityScale > 1),
                        fontSize = 10.sp,
                        color = palette.textSecondary,
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(palette.bgApp).padding(8.dp),
                    )
                }
                if (topicReports.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        topicReports.take(6).forEach { rep ->
                            PillChip(rep.periodKey, activeReport?.id == rep.id, palette) {
                                selectedReportId = rep.id
                            }
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                if (generating) {
                    Column(
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(palette.bgSubtle).padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            if (isThinking) "模型正在思考…" else if (controller.aiConfig.streamEnabled) "正在实时接收分析内容…" else "正在等待模型返回…",
                            fontSize = 11.sp,
                            color = palette.textTertiary,
                        )
                        Text(
                            streamingText.ifEmpty { "等待模型输出…" },
                            fontSize = 13.sp,
                            color = palette.textPrimary,
                        )
                    }
                } else {
                    if (activeReport != null) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("${activeReport.periodKey} · ${activeReport.modelName ?: "AI"}", fontSize = 11.sp, color = palette.textTertiary)
                            TextButton(onClick = {
                                val md = "# ${activeTopic?.name ?: "事件"} · ${activeReport.periodKey} 总结\n\n- 模型：${activeReport.modelName ?: "AI"}\n\n${activeReport.markdownContent}\n"
                                val intent = Intent(Intent.ACTION_SEND).apply {
                                    type = "text/plain"
                                    putExtra(Intent.EXTRA_SUBJECT, "${activeTopic?.name ?: "记"} · ${activeReport.periodKey} 总结")
                                    putExtra(Intent.EXTRA_TEXT, md)
                                }
                                context.startActivity(Intent.createChooser(intent, "导出 Markdown"))
                            }) { Text("导出 Markdown", fontSize = 11.sp) }
                        }
                    }
                    Text(
                        activeReport?.markdownContent ?: "点击「生成总结」获取当前周期的 AI 规律解读",
                        fontSize = 13.sp,
                        color = if (activeReport != null) palette.textPrimary else palette.textTertiary,
                    )
                }
            }
        }
    }
}

// MARK: - 4. Settings Screen (1st-level overview + 2nd-level subpages)

@Composable
private fun SettingsNavRow(
    title: String,
    desc: String,
    meta: String,
    palette: JiPalette,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            Text(desc, fontSize = 11.sp, color = palette.textTertiary)
        }
        Spacer(Modifier.width(8.dp))
        Text(meta, fontSize = 12.sp, color = palette.textTertiary, maxLines = 1)
        Spacer(Modifier.width(6.dp))
        Text("›", fontSize = 18.sp, color = palette.textTertiary)
    }
}

@Composable
fun SettingsScreen(controller: JiAppController, palette: JiPalette) {
    val context = LocalContext.current
    var subPage by remember { mutableStateOf("root") } // root | record | location | ai | sync
    var showManageTopics by remember { mutableStateOf(false) }

    var baseUrl by remember(controller.aiConfig) { mutableStateOf(controller.aiConfig.baseUrl) }
    var model by remember(controller.aiConfig) { mutableStateOf(controller.aiConfig.model) }
    var apiKey by remember(controller.aiConfig) { mutableStateOf(controller.aiConfig.apiKey) }
    var timeoutSecRaw by remember(controller.aiConfig) { mutableStateOf(controller.aiConfig.timeoutSec.toString()) }
    var streamEnabled by remember(controller.aiConfig) { mutableStateOf(controller.aiConfig.streamEnabled) }
    var customPref by remember(controller.aiConfig) { mutableStateOf(controller.aiConfig.customPreference) }
    var systemPrompt by remember(controller.aiConfig) {
        mutableStateOf(controller.aiConfig.systemPrompt.ifBlank { AiClientConfig.DEFAULT_SYSTEM_PROMPT })
    }
    var promptExpanded by remember { mutableStateOf(false) }
    var aiTesting by remember { mutableStateOf(false) }
    var aiTestFeedback by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
    var davUrl by remember(controller.webdavConfig) { mutableStateOf(controller.webdavConfig.endpointUrl) }
    var davUser by remember(controller.webdavConfig) { mutableStateOf(controller.webdavConfig.username) }
    var davPass by remember(controller.webdavConfig) { mutableStateOf(controller.webdavConfig.password) }
    var davPhrase by remember(controller.webdavConfig) { mutableStateOf(controller.webdavConfig.passphrase) }
    var peerUrl by remember(controller.savedPeerUrl) { mutableStateOf(controller.savedPeerUrl) }
    var peerCode by remember { mutableStateOf("") }
    var peerPhrase by remember { mutableStateOf("") }
    var showQrScanner by remember { mutableStateOf(false) }

    DisposableEffect(subPage) {
        if (subPage == "sync") {
            controller.startPeerDiscovery()
        }
        onDispose {
            if (subPage == "sync") {
                controller.stopPeerServer()
                controller.stopPeerDiscovery()
            }
        }
    }

    var geoProvider by remember(controller.geocodingConfig) { mutableStateOf(controller.geocodingConfig.provider) }
    var geoCustomUrl by remember(controller.geocodingConfig) { mutableStateOf(controller.geocodingConfig.customUrl) }
    var qwHost by remember(controller.qweatherConfig) { mutableStateOf(controller.qweatherConfig.apiHost) }
    var qwKey by remember(controller.qweatherConfig) { mutableStateOf(controller.qweatherConfig.apiKey) }

    var notice by remember { mutableStateOf<String?>(null) }
    var healthPreview by remember { mutableStateOf<String?>(null) }
    var healthBusy by remember { mutableStateOf(false) }

    BackHandler(enabled = subPage != "root") {
        notice = null
        subPage = "root"
    }
    var cityQuery by remember { mutableStateOf("") }
    var cityResults by remember { mutableStateOf<List<PresetCity>>(emptyList()) }
    var searchingCity by remember { mutableStateOf(false) }

    val healthPermissionLauncher = rememberLauncherForActivityResult(
        PermissionController.createRequestPermissionResultContract()
    ) { granted ->
        if (granted.any { it in HealthConnectService.PERMISSIONS }) {
            controller.setHealthSync(true)
            healthBusy = true
            controller.testReadTodayHealth { summary ->
                healthPreview = summary
                healthBusy = false
                notice = "已开启健康数据记录"
            }
        } else {
            controller.setHealthSync(false)
            notice = "未授予健康数据权限"
        }
    }

    val locationPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            controller.detectCurrentLocation { notice = it }
        } else {
            notice = "未获得定位权限，可直接输入城市名搜索"
        }
    }

    val notifPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (!granted) {
            notice = "未授予通知权限，将在应用内保留温和提醒"
        }
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            showQrScanner = true
        } else {
            notice = "未获得相机权限，可直接点击附近设备或手动输入地址"
        }
    }

    val importJsonLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        notice = runCatching {
            val text = context.contentResolver.openInputStream(uri)?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
                ?: return@runCatching "导入失败：无法读取所选文件"
            controller.importJsonBackup(text)
        }.getOrElse { "导入失败：无法读取所选文件" }
    }

    val reminderSummary = controller.reminderRule?.let { r ->
        if (!r.enabled) "已关闭"
        else if (r.strategy == "same_day_evening") "每晚 ${r.triggerTimeHhmm}"
        else "次日 ${r.triggerTimeHhmm}"
    } ?: "已关闭"

    fun shareText(title: String, text: String) {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_TEXT, text)
        }
        context.startActivity(Intent.createChooser(intent, title))
    }

    val subTitles = mapOf(
        "record" to "记录与提醒",
        "location" to "天气与定位",
        "health" to "健康数据",
        "ai" to "AI 分析",
        "sync" to "数据与同步",
    )

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = pagePadding(palette),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (subPage == "root") {
            item { Text("设置", fontSize = 26.sp, fontWeight = FontWeight.Bold, color = palette.textPrimary) }

            item {
                JiCard(palette) {
                    Text("外观", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("system" to "跟随", "light" to "浅色", "dark" to "深色").forEach { (k, l) ->
                            PillChip(l, controller.themePref == k, palette) { controller.setTheme(k) }
                        }
                    }
                    Spacer(Modifier.height(12.dp))
                    Text("界面风格", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                    controller.styles.chunked(2).forEach { row ->
                        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            row.forEach { style ->
                                val selected = palette.style.id == style.id
                                if (palette.style.id == "glass") {
                                    Box(
                                        modifier = Modifier
                                            .weight(1f)
                                            .glassSurface(palette, style.cardRadius, active = selected)
                                            .clip(RoundedCornerShape(style.cardRadius))
                                            .clickable { controller.selectInterfaceStyle(style) },
                                    ) {
                                        Text(
                                            style.label,
                                            fontSize = 13.sp,
                                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                                            color = if (selected) palette.accentText else palette.textPrimary,
                                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                                        )
                                    }
                                } else {
                                    Surface(
                                        selected = selected,
                                        onClick = { controller.selectInterfaceStyle(style) },
                                        modifier = Modifier.weight(1f),
                                        shape = RoundedCornerShape(style.cardRadius),
                                        color = if (selected) palette.accentSoft else palette.bgSurface,
                                        border = BorderStroke(1.dp, if (selected) palette.accent else palette.borderSubtle),
                                    ) {
                                        Text(style.label, fontSize = 13.sp, color = if (selected) palette.accentText else palette.textPrimary,
                                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp))
                                    }
                                }
                            }
                        }
                    }
                }
            }

            item {
                JiCard(palette) {
                    SettingsNavRow(
                        title = "记录与提醒",
                        desc = "常用事件与补记偏好",
                        meta = "${controller.topics.size} 项 · $reminderSummary",
                        palette = palette,
                    ) { notice = null; subPage = "record" }
                    HorizontalDivider(color = palette.borderSubtle)
                    SettingsNavRow(
                        title = "天气与定位",
                        desc = "常用城市、自动定位与搜索源",
                        meta = if (controller.autoWeatherEnabled) controller.defaultCity.label else "已关闭",
                        palette = palette,
                    ) { notice = null; subPage = "location" }
                    HorizontalDivider(color = palette.borderSubtle)
                    SettingsNavRow(
                        title = "健康数据",
                        desc = "睡眠、步数与静息心率授权",
                        meta = if (controller.healthSyncEnabled) "已开启" else "未开启",
                        palette = palette,
                    ) { notice = null; subPage = "health" }
                    HorizontalDivider(color = palette.borderSubtle)
                    SettingsNavRow(
                        title = "AI 分析",
                        desc = "模型接口与密钥",
                        meta = controller.aiConfig.model.ifBlank { "未配置" },
                        palette = palette,
                    ) { notice = null; subPage = "ai" }
                    HorizontalDivider(color = palette.borderSubtle)
                    SettingsNavRow(
                        title = "数据与同步",
                        desc = "备份导出与云同步",
                        meta = if (controller.webdavConfig.endpointUrl.isNotBlank()) "已配置" else "未配置",
                        palette = palette,
                    ) { notice = null; subPage = "sync" }
                }
            }
        } else {
            item {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(
                        onClick = { notice = null; subPage = "root" },
                        shape = RoundedCornerShape(palette.style.controlRadius),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                    ) { Text("‹ 设置", fontSize = 13.sp) }
                    Text(subTitles[subPage] ?: "设置", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = palette.textPrimary)
                }
            }

            notice?.let { msg ->
                item {
                    Text(msg, fontSize = 12.sp, color = palette.accentText, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(palette.accentSoft).padding(10.dp))
                }
            }

            when (subPage) {
                "record" -> {
                    val rule = controller.reminderRule
                    val remMode = when {
                        rule == null || !rule.enabled -> "off"
                        rule.strategy == "same_day_evening" -> "same_day_evening"
                        else -> "next_day_morning"
                    }
                    val remTime = rule?.triggerTimeHhmm?.takeIf { it.contains(":") } ?: "09:30"
                    item {
                        JiCard(palette) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Column {
                                    Text("常用事件", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                    Text("管理名称、程度档位与常用标签", fontSize = 11.sp, color = palette.textTertiary)
                                }
                                OutlinedButton(onClick = { showManageTopics = true }) { Text("管理", fontSize = 12.sp) }
                            }
                            HorizontalDivider(modifier = Modifier.padding(vertical = 10.dp), color = palette.borderSubtle)
                            Text("补记提醒", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                            Spacer(Modifier.height(2.dp))
                            Text("漏记时温和提醒，可自定义具体提醒时间", fontSize = 11.sp, color = palette.textTertiary)
                            Spacer(Modifier.height(8.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf(
                                    "off" to "已关闭",
                                    "next_day_morning" to "次日补记",
                                    "same_day_evening" to "当晚提醒",
                                ).forEach { (k, label) ->
                                    PillChip(label, remMode == k, palette) {
                                        if (k == "off") {
                                            controller.updateReminderRule(false, "next_day_morning", remTime)
                                            notice = "已关闭补记提醒"
                                        } else {
                                            val nextTime = when {
                                                k == "same_day_evening" && remTime == "09:30" -> "21:00"
                                                k == "next_day_morning" && remTime == "21:00" -> "09:30"
                                                else -> remTime
                                            }
                                            controller.updateReminderRule(true, k, nextTime)
                                            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                                                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                                            }
                                            notice = if (k == "same_day_evening") "已设为每晚 $nextTime 提醒" else "已设为次日 $nextTime 提醒"
                                        }
                                    }
                                }
                            }
                            if (remMode != "off") {
                                HorizontalDivider(modifier = Modifier.padding(vertical = 10.dp), color = palette.borderSubtle)
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text("提醒时间", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                        Text(
                                            if (remMode == "same_day_evening") "每天固定时间提醒记录当日" else "次日固定时间提醒补记昨日",
                                            fontSize = 11.sp,
                                            color = palette.textTertiary,
                                        )
                                    }
                                    OutlinedButton(onClick = {
                                        val parts = remTime.split(":").mapNotNull { it.toIntOrNull() }
                                        val initH = (parts.getOrNull(0) ?: 9).coerceIn(0, 23)
                                        val initM = (parts.getOrNull(1) ?: 30).coerceIn(0, 59)
                                        TimePickerDialog(
                                            context,
                                            { _, h, m ->
                                                val hhmm = String.format("%02d:%02d", h, m)
                                                controller.updateReminderRule(true, remMode, hhmm)
                                                notice = if (remMode == "same_day_evening") "已设为每晚 $hhmm 提醒" else "已设为次日 $hhmm 提醒"
                                            },
                                            initH,
                                            initM,
                                            true,
                                        ).show()
                                    }) {
                                        Text(remTime, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                    }
                                }
                            }
                        }
                    }
                }

                "location" -> {
                    item {
                        JiCard(palette) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Column {
                                    Text("自动记录天气", fontSize = 14.sp, color = palette.textPrimary)
                                    Text("记录后后台补充温湿度与空气质量", fontSize = 11.sp, color = palette.textTertiary)
                                }
                                Switch(checked = controller.autoWeatherEnabled, onCheckedChange = { controller.setAutoWeather(it) })
                            }
                            HorizontalDivider(modifier = Modifier.padding(vertical = 10.dp), color = palette.borderSubtle)
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("当前城市：${controller.defaultCity.label}", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                    Text(controller.defaultCity.region ?: "${controller.defaultCity.latitude}, ${controller.defaultCity.longitude}", fontSize = 11.sp, color = palette.textTertiary)
                                }
                                OutlinedButton(onClick = { locationPermissionLauncher.launch(Manifest.permission.ACCESS_COARSE_LOCATION) }) {
                                    Text("自动定位", fontSize = 12.sp)
                                }
                            }
                        }
                    }

                    item {
                        JiCard(palette) {
                            Text("搜索城市或区县", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                            Spacer(Modifier.height(8.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                OutlinedTextField(
                                    value = cityQuery,
                                    onValueChange = { cityQuery = it },
                                    placeholder = { Text("输入城市或区县名称", fontSize = 12.sp) },
                                    singleLine = true,
                                    modifier = Modifier.weight(1f),
                                )
                                Button(
                                    enabled = !searchingCity && cityQuery.isNotBlank(),
                                    onClick = {
                                        searchingCity = true
                                        controller.searchCities(cityQuery, GeocodingConfig(geoProvider, geoCustomUrl)) { hits ->
                                            cityResults = hits
                                            searchingCity = false
                                            if (hits.isEmpty()) notice = "未找到匹配地名，可尝试包含省市名称或切换搜索源"
                                        }
                                    },
                                ) { Text(if (searchingCity) "搜索中" else "搜索", fontSize = 12.sp) }
                            }
                            if (cityResults.isNotEmpty()) {
                                Spacer(Modifier.height(8.dp))
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                                    cityResults.forEach { c ->
                                        val text = if (c.region != null) "${c.label} · ${c.region}" else c.label
                                        PillChip(text, controller.defaultCity.key == c.key, palette) {
                                            controller.setCity(c)
                                            notice = "已切换为：${c.label}"
                                            cityResults = emptyList()
                                            cityQuery = ""
                                        }
                                    }
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            Text("常用快选", fontSize = 11.sp, color = palette.textTertiary)
                            Spacer(Modifier.height(6.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                                PresetCity.ALL.forEach { c ->
                                    PillChip(c.label, controller.defaultCity.key == c.key, palette) {
                                        controller.setCity(c)
                                        notice = "已切换为：${c.label}"
                                    }
                                }
                            }
                        }
                    }

                    item {
                        JiCard(palette) {
                            Text("城市搜索源", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                            Spacer(Modifier.height(8.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf("nominatim" to "OpenStreetMap", "open_meteo" to "Open-Meteo", "custom" to "自定义").forEach { (k, l) ->
                                    PillChip(l, geoProvider == k, palette) {
                                        geoProvider = k
                                        if (k != "custom") {
                                            controller.saveGeocodingConfig(GeocodingConfig(k, geoCustomUrl))
                                            notice = "搜索源已切换为：$l"
                                        }
                                    }
                                }
                            }
                            Spacer(Modifier.height(6.dp))
                            val desc = when (geoProvider) {
                                "open_meteo" -> "备用全球地名源"
                                "custom" -> "填写自建或第三方搜索地址（用 {query} 代表关键词）"
                                else -> "精准匹配国内省市区县与同名区分"
                            }
                            Text(desc, fontSize = 11.sp, color = palette.textTertiary)
                            if (geoProvider == "custom") {
                                Spacer(Modifier.height(8.dp))
                                OutlinedTextField(
                                    value = geoCustomUrl,
                                    onValueChange = { geoCustomUrl = it },
                                    placeholder = { Text("https://example.com/geocode?q={query}", fontSize = 12.sp) },
                                    singleLine = true,
                                    modifier = Modifier.fillMaxWidth(),
                                )
                                Spacer(Modifier.height(8.dp))
                                Button(onClick = {
                                    controller.saveGeocodingConfig(GeocodingConfig("custom", geoCustomUrl))
                                    notice = "已保存自定义搜索源"
                                }) { Text("保存") }
                            }
                        }
                    }

                    item {
                        JiCard(palette) {
                            Text("和风天气（选填）", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                            Spacer(Modifier.height(4.dp))
                            Text("填个人免费 Key 后实时记录优先用国内实测并补充过敏指数，补记自动回退历史气象", fontSize = 11.sp, color = palette.textTertiary)
                            Spacer(Modifier.height(8.dp))
                            OutlinedTextField(
                                value = qwHost,
                                onValueChange = { qwHost = it },
                                label = { Text("接口域名（API Host）") },
                                placeholder = { Text("https://xxxx.re.qweatherapi.com", fontSize = 12.sp) },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Spacer(Modifier.height(6.dp))
                            OutlinedTextField(
                                value = qwKey,
                                onValueChange = { qwKey = it },
                                label = { Text("API 密钥（留空默认 Open-Meteo）") },
                                singleLine = true,
                                visualTransformation = PasswordVisualTransformation(),
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Spacer(Modifier.height(10.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = {
                                    controller.testQWeather(QWeatherConfig(qwHost, qwKey)) { notice = it }
                                }) { Text("测试连接") }
                                Button(onClick = {
                                    controller.saveQWeatherConfig(QWeatherConfig(qwHost, qwKey))
                                    notice = if (qwHost.isNotBlank() && qwKey.isNotBlank()) "已保存和风天气配置" else "已清除和风天气配置"
                                }) { Text("保存") }
                            }
                        }
                    }
                }

                "health" -> {
                    val available = controller.isHealthAvailable()
                    item {
                        JiCard(palette) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("记录时自动附带健康数据", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                    Text("仅在您授权后读取当日睡眠、步数与静息心率", fontSize = 11.sp, color = palette.textTertiary)
                                }
                                Switch(
                                    checked = controller.healthSyncEnabled,
                                    enabled = available && !healthBusy,
                                    onCheckedChange = { enabled ->
                                        if (!enabled) {
                                            controller.setHealthSync(false)
                                            notice = "已关闭健康数据记录"
                                        } else {
                                            controller.checkHealthPermissions { hasAny ->
                                                if (hasAny) {
                                                    controller.setHealthSync(true)
                                                    healthBusy = true
                                                    controller.testReadTodayHealth { summary ->
                                                        healthPreview = summary
                                                        healthBusy = false
                                                        notice = "已开启健康数据记录"
                                                    }
                                                } else {
                                                    healthPermissionLauncher.launch(HealthConnectService.PERMISSIONS)
                                                }
                                            }
                                        }
                                    },
                                )
                            }
                            Spacer(Modifier.height(8.dp))
                            Text(
                                controller.healthStatusText(),
                                fontSize = 11.sp,
                                color = if (available) palette.textTertiary else palette.danger,
                            )
                        }
                    }

                    item {
                        JiCard(palette) {
                            Text("授权与测试", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                            Spacer(Modifier.height(8.dp))
                            Button(
                                enabled = available && !healthBusy,
                                onClick = {
                                    notice = null
                                    controller.checkHealthPermissions { hasAny ->
                                        if (hasAny) {
                                            controller.setHealthSync(true)
                                            healthBusy = true
                                            controller.testReadTodayHealth { summary ->
                                                healthPreview = summary
                                                healthBusy = false
                                                notice = "读取完成"
                                            }
                                        } else {
                                            healthPermissionLauncher.launch(HealthConnectService.PERMISSIONS)
                                        }
                                    }
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                            ) {
                                Text(if (healthBusy) "读取中…" else "授权并测试读取今日数据", fontSize = 12.sp)
                            }
                            healthPreview?.let { preview ->
                                Spacer(Modifier.height(8.dp))
                                Text(preview, fontSize = 12.sp, color = palette.textSecondary)
                            }
                            Spacer(Modifier.height(8.dp))
                            Text(
                                "如需撤销权限，可在系统「设置 → 健康连接」中随时关闭。",
                                fontSize = 11.sp,
                                color = palette.textTertiary,
                            )
                        }
                    }
                }

                "ai" -> {
                    item {
                        JiCard(palette) {
                            Text("服务商预设", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                            Spacer(Modifier.height(8.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                                AiProviderPreset.ALL.forEach { p ->
                                    PillChip(p.label, baseUrl == p.baseUrl, palette) { baseUrl = p.baseUrl; model = p.model }
                                }
                            }
                            Spacer(Modifier.height(8.dp))
                            OutlinedTextField(value = baseUrl, onValueChange = { baseUrl = it }, label = { Text("接口地址") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(6.dp))
                            OutlinedTextField(value = model, onValueChange = { model = it }, label = { Text("模型名称") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(6.dp))
                            OutlinedTextField(value = apiKey, onValueChange = { apiKey = it }, label = { Text("API 密钥（本地模型可留空）") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(6.dp))
                            OutlinedTextField(value = timeoutSecRaw, onValueChange = { timeoutSecRaw = it.filter(Char::isDigit) }, label = { Text("超时时长（秒，10–600）") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(8.dp))
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("流式输出", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                    Text("开启后实时显示生成内容，关闭则等待完整返回", fontSize = 11.sp, color = palette.textTertiary)
                                }
                                Switch(checked = streamEnabled, onCheckedChange = { streamEnabled = it })
                            }
                            Spacer(Modifier.height(8.dp))
                            val resolvedTimeout = (timeoutSecRaw.toIntOrNull() ?: 120).coerceIn(10, 600)
                            val storedPrompt = if (systemPrompt.trim() == AiClientConfig.DEFAULT_SYSTEM_PROMPT.trim()) "" else systemPrompt.trim()
                            val currentCfg = AiClientConfig(baseUrl, model, apiKey, resolvedTimeout, streamEnabled, customPref, storedPrompt)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(
                                    enabled = !aiTesting,
                                    onClick = {
                                        aiTesting = true
                                        aiTestFeedback = null
                                        controller.testAi(currentCfg) { ok, msg ->
                                            aiTesting = false
                                            aiTestFeedback = ok to msg
                                            notice = msg
                                        }
                                    },
                                ) { Text(if (aiTesting) "测试中…" else "测试连接") }
                                Button(
                                    enabled = !aiTesting,
                                    onClick = {
                                        controller.saveAi(currentCfg)
                                        timeoutSecRaw = resolvedTimeout.toString()
                                        notice = "已保存模型配置"
                                    },
                                ) { Text("保存配置") }
                            }
                            aiTestFeedback?.let { (ok, msg) ->
                                Spacer(Modifier.height(6.dp))
                                Text(
                                    (if (ok) "✓ " else "✕ ") + msg,
                                    fontSize = 12.sp,
                                    color = if (ok) palette.accentText else palette.danger,
                                )
                            }
                            HorizontalDivider(modifier = Modifier.padding(vertical = 10.dp), color = palette.borderSubtle)
                            OutlinedTextField(
                                value = customPref,
                                onValueChange = { customPref = it },
                                label = { Text("分析偏好（选填）") },
                                placeholder = { Text("如：更简短直接、关注作息与饮食…", fontSize = 12.sp) },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Spacer(Modifier.height(8.dp))
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text("系统提示词", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    TextButton(onClick = { promptExpanded = !promptExpanded }) { Text(if (promptExpanded) "收起" else "编辑全文", fontSize = 12.sp) }
                                    TextButton(onClick = {
                                        systemPrompt = AiClientConfig.DEFAULT_SYSTEM_PROMPT
                                        notice = "已恢复默认提示词，点击保存生效"
                                    }) { Text("恢复默认", fontSize = 12.sp) }
                                }
                            }
                            if (promptExpanded) {
                                OutlinedTextField(
                                    value = systemPrompt,
                                    onValueChange = { systemPrompt = it },
                                    minLines = 6,
                                    maxLines = 12,
                                    modifier = Modifier.fillMaxWidth(),
                                )
                            }
                            Spacer(Modifier.height(10.dp))
                            Button(
                                enabled = !aiTesting,
                                onClick = {
                                    controller.saveAi(currentCfg)
                                    timeoutSecRaw = resolvedTimeout.toString()
                                    notice = "已保存模型与提示词配置"
                                },
                            ) { Text("保存提示词与配置") }
                        }
                    }
                }

                "sync" -> {
                    item {
                        JiCard(palette) {
                            Text("本地备份", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                            Spacer(Modifier.height(8.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = { shareText("记 · 数据备份 JSON", controller.exportJsonBackup()) }) { Text("导出 JSON") }
                                OutlinedButton(onClick = { shareText("记 · 表格 CSV", controller.exportCsv()) }) { Text("导出 CSV") }
                            }
                            Spacer(Modifier.height(8.dp))
                            OutlinedButton(onClick = {
                                importJsonLauncher.launch(arrayOf("application/json", "text/plain", "*/*"))
                            }) { Text("导入 JSON 备份") }
                            Spacer(Modifier.height(6.dp))
                            Text("导入会与本地记录合并，不会覆盖未改动的记录。", fontSize = 11.sp, color = palette.textTertiary)
                        }
                    }

                    item {
                        JiCard(palette) {
                            Text("局域网点对点同步", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                            Spacer(Modifier.height(4.dp))
                            Text("同一局域网内自动发现附近设备，扫码或输入配对码即可双向同步。", fontSize = 11.sp, color = palette.textTertiary)
                            Spacer(Modifier.height(8.dp))
                            val srvUrl = controller.peerServerUrl
                            val srvCode = controller.peerServerCode
                            val srvQr = controller.peerServerQrUri
                            if (srvUrl != null && srvCode != null) {
                                val qrBitmap = remember(srvQr) { srvQr?.let { generateQrImageBitmap(it, 360) } }
                                Column(
                                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(palette.accentSoft).padding(10.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Text("本机服务运行中（请保持此页打开）", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = palette.accentText)
                                    if (qrBitmap != null) {
                                        Box(
                                            modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(10.dp))
                                                    .background(Color.White)
                                                    .padding(8.dp),
                                            ) {
                                                Image(
                                                    bitmap = qrBitmap,
                                                    contentDescription = "局域网同步二维码",
                                                    modifier = Modifier.size(152.dp),
                                                )
                                            }
                                        }
                                        Text("另一台手机扫码即可一键双向同步", fontSize = 11.sp, color = palette.textTertiary)
                                    }
                                    Text("连接地址：$srvUrl", fontSize = 13.sp, color = palette.textPrimary)
                                    Text("6 位配对码：$srvCode", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = palette.textPrimary)
                                    Spacer(Modifier.height(2.dp))
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        OutlinedButton(onClick = { controller.startPeerServer(peerPhrase) { notice = it } }) { Text("刷新配对码", fontSize = 12.sp) }
                                        OutlinedButton(
                                            onClick = { controller.stopPeerServer(); notice = "已停止本机局域网服务" },
                                            colors = ButtonDefaults.outlinedButtonColors(contentColor = palette.danger),
                                        ) { Text("停止服务", fontSize = 12.sp) }
                                    }
                                }
                            } else {
                                OutlinedButton(onClick = { controller.startPeerServer(peerPhrase) { notice = it } }) {
                                    Text("开启本机服务（等待其他设备连接）", fontSize = 12.sp)
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text("附近设备", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                                OutlinedButton(
                                    enabled = !controller.peerSyncing,
                                    onClick = { cameraPermissionLauncher.launch(Manifest.permission.CAMERA) },
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                                ) { Text("扫码一键同步", fontSize = 12.sp) }
                            }
                            Spacer(Modifier.height(4.dp))
                            if (controller.discoveredPeers.isEmpty()) {
                                Text("正在自动发现同一局域网内已开启服务的设备…", fontSize = 11.sp, color = palette.textTertiary)
                            } else {
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                                ) {
                                    controller.discoveredPeers.forEach { peer ->
                                        val label = if (peer.encrypted) "📡 ${peer.name} · 加密" else "📡 ${peer.name}"
                                        PillChip(label, peerUrl == peer.url, palette) {
                                            peerUrl = peer.url
                                            notice = "已选中附近设备「${peer.name}」，请输入 6 位配对码或扫码同步"
                                        }
                                    }
                                }
                            }
                            Spacer(Modifier.height(8.dp))
                            OutlinedTextField(
                                value = peerUrl,
                                onValueChange = { peerUrl = it },
                                label = { Text("对方设备地址") },
                                placeholder = { Text("http://192.168.1.8:17820", fontSize = 12.sp) },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Spacer(Modifier.height(6.dp))
                            OutlinedTextField(
                                value = peerCode,
                                onValueChange = { peerCode = it.filter(Char::isDigit).take(6) },
                                label = { Text("对方 6 位配对码") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Spacer(Modifier.height(6.dp))
                            OutlinedTextField(
                                value = peerPhrase,
                                onValueChange = { peerPhrase = it },
                                label = { Text("加密口令（选填，两端保持一致）") },
                                singleLine = true,
                                visualTransformation = PasswordVisualTransformation(),
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Spacer(Modifier.height(10.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(
                                    enabled = !controller.peerSyncing,
                                    onClick = { controller.testPeerConnection(peerUrl, peerCode) { notice = it } },
                                ) { Text("测试连接") }
                                Button(
                                    enabled = !controller.peerSyncing,
                                    onClick = { controller.syncWithPeer(peerUrl, peerCode, peerPhrase) { notice = it } },
                                    colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                                ) { Text(if (controller.peerSyncing) "同步中…" else "立即双向同步") }
                            }
                        }
                    }

                    item {
                        JiCard(palette) {
                            Text("WebDAV 云同步", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.textPrimary)
                            Spacer(Modifier.height(8.dp))
                            OutlinedTextField(value = davUrl, onValueChange = { davUrl = it }, label = { Text("同步地址") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(6.dp))
                            OutlinedTextField(value = davUser, onValueChange = { davUser = it }, label = { Text("账号") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(6.dp))
                            OutlinedTextField(value = davPass, onValueChange = { davPass = it }, label = { Text("应用密码") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(6.dp))
                            OutlinedTextField(value = davPhrase, onValueChange = { davPhrase = it }, label = { Text("加密口令（选填）") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(10.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = { controller.testWebDav(WebDavConfig(davUrl, davUser, davPass, davPhrase)) { notice = it } }) { Text("测试连接") }
                                Button(
                                    enabled = !controller.syncing,
                                    onClick = { controller.syncNow(WebDavConfig(davUrl, davUser, davPass, davPhrase)) { notice = it } },
                                ) { Text(if (controller.syncing) "同步中…" else "立即同步") }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showManageTopics) {
        TopicManageDialog(controller, palette, onDismiss = { showManageTopics = false })
    }

    if (showQrScanner) {
        QrScannerDialog(
            palette = palette,
            onScanned = { scannedUrl, scannedCode ->
                showQrScanner = false
                peerUrl = scannedUrl
                peerCode = scannedCode
                notice = "已扫码识别设备，正在双向同步…"
                controller.syncWithPeer(scannedUrl, scannedCode, peerPhrase) { notice = it }
            },
            onDismiss = { showQrScanner = false },
        )
    }
}
