package app.ji.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.ji.core.EventTopic

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TopicActions(
    topics: List<EventTopic>,
    counts: Map<String, Int>,
    palette: JiPalette,
    open: (EventTopic) -> Unit,
) {
    val style = palette.style
    val layout = style.topicLayout
    when (layout) {
        "list" -> Surface(
            color = palette.bgSurface,
            shape = RoundedCornerShape(style.cardRadius),
            shadowElevation = style.elevation,
        ) {
            Column {
                topics.forEachIndexed { index, topic ->
                    if (index > 0) HorizontalDivider(Modifier.padding(start = 68.dp), color = palette.borderSubtle)
                    Row(
                        Modifier.fillMaxWidth().clickable(role = Role.Button) { open(topic) }.padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Box(Modifier.size(40.dp).background(palette.accentSoft, CircleShape), Alignment.Center) {
                            TopicIconView(topic.icon, 23.dp)
                        }
                        Text(topic.name, Modifier.weight(1f), color = palette.textPrimary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        MonthCount(counts[topic.id], palette.textSecondary)
                        Text("＋", color = palette.accent, fontSize = 19.sp)
                    }
                }
            }
        }
        "carousel" -> LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            items(topics, key = { it.id }) { topic ->
                Surface(
                    onClick = { open(topic) },
                    modifier = Modifier.width(160.dp),
                    color = palette.bgSurface,
                    shape = RoundedCornerShape(style.cardRadius),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                ) {
                    Column(Modifier.padding(16.dp)) {
                        Row(
                            Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            TopicIconView(topic.icon, 30.dp)
                            Box(
                                Modifier.size(28.dp).background(palette.accentSoft, CircleShape),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text("＋", color = palette.accent, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                        Spacer(Modifier.height(22.dp))
                        Text(topic.name, color = palette.textPrimary, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        MonthCount(counts[topic.id], palette.textSecondary)
                    }
                }
            }
        }
        "wrap" -> FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            topics.forEach { topic ->
                Surface(onClick = { open(topic) }, color = palette.accentSoft, shape = RoundedCornerShape(16.dp)) {
                    Row(
                        Modifier.heightIn(min = 48.dp).padding(horizontal = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        TopicIconView(topic.icon, 21.dp)
                        Text(topic.name, Modifier.widthIn(max = 128.dp), color = palette.accentText,
                            maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        MonthCount(counts[topic.id], palette.accentText)
                    }
                }
            }
        }
        "deck" -> Column(Modifier.fillMaxWidth()) {
            topics.chunked(3).forEach { row ->
                Row(Modifier.fillMaxWidth()) {
                    row.forEach { topic ->
                        GlassButton(
                            palette = palette,
                            onClick = { open(topic) },
                            modifier = Modifier.weight(1f).padding(vertical = 8.dp),
                            caption = {
                                Spacer(Modifier.height(6.dp))
                                Text(topic.name, fontSize = 14.sp, fontWeight = FontWeight.Medium,
                                    color = palette.textPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                MonthCount(counts[topic.id], palette.textSecondary)
                            },
                        ) {
                            TopicIconView(topic.icon, 32.dp)
                        }
                    }
                    if (row.size < 3 && topics.size > 3) Spacer(Modifier.weight((3 - row.size).toFloat()))
                }
            }
        }
        else -> {
            val tiles = layout == "mosaic"
            val gap = if (tiles) 5.dp else 10.dp
            Column(verticalArrangement = Arrangement.spacedBy(gap)) {
                var index = 0
                while (index < topics.size) {
                    val start = index
                    val span = if (tiles && (start % 3 == 0 || start == topics.lastIndex)) 1 else 2
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                        topics.subList(start, minOf(start + span, topics.size)).forEachIndexed { offset, topic ->
                            val color = style.tileColors[(start + offset) % style.tileColors.size]
                            Surface(
                                onClick = { open(topic) },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(style.cardRadius),
                                color = if (tiles) color else palette.bgSurface,
                                border = if (tiles) null else BorderStroke(1.dp, palette.borderSubtle),
                            ) {
                                if (tiles) {
                                    TileContent(topic, counts[topic.id] ?: 0, span == 1)
                                } else {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 14.dp),
                                        horizontalArrangement = Arrangement.spacedBy(7.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        TopicIconView(topic.icon, 24.dp)
                                        Column(Modifier.weight(1f)) {
                                            Text(topic.name, color = palette.textPrimary, fontSize = 15.sp,
                                                fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            MonthCount(counts[topic.id], palette.textTertiary)
                                        }
                                        Text("＋", fontSize = 16.sp, color = palette.accent)
                                    }
                                }
                            }
                        }
                        if (span == 2 && start == topics.lastIndex) Spacer(Modifier.weight(1f))
                    }
                    index += span
                }
            }
        }
    }
}

@Composable
private fun MonthCount(count: Int?, color: Color) {
    Text("本月 ${count ?: 0} 次", fontSize = 12.sp, color = color, maxLines = 1)
}

@Composable
private fun TileContent(topic: EventTopic, count: Int, wide: Boolean) {
    Column(Modifier.padding(14.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            TopicIconView(topic.icon, if (wide) 38.dp else 28.dp)
            Text("本月 $count 次", fontSize = 12.sp, color = Color.White)
        }
        Spacer(Modifier.height(if (wide) 14.dp else 35.dp))
        Text(topic.name, color = Color.White, fontSize = if (wide) 26.sp else 18.sp, fontWeight = FontWeight.Light,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TopicFilters(topics: List<EventTopic>, activeId: String?, palette: JiPalette, select: (String) -> Unit) {
    if (topics.isEmpty()) return
    val layout = palette.style.topicLayout
    val gap = Arrangement.spacedBy(if (layout == "mosaic") 4.dp else 8.dp)
    val filter: @Composable (Int, EventTopic) -> Unit = { index, topic ->
        val selected = topic.id == activeId
        val color = when {
            layout == "mosaic" -> palette.style.tileColors[index % palette.style.tileColors.size]
            selected && layout == "list" -> palette.accent
            selected -> palette.accentSoft
            layout == "deck" -> Color.Transparent
            else -> palette.bgSurface
        }
        val ink = when {
            layout == "mosaic" -> Color.White
            selected && layout == "list" -> palette.onAccent
            selected -> palette.accentText
            else -> palette.textPrimary
        }
        val vertical = layout == "deck" || layout == "carousel" || layout == "mosaic"
        val shape = RoundedCornerShape(if (vertical) palette.style.cardRadius else palette.style.controlRadius)
        val name: @Composable () -> Unit = {
            Text(topic.name, fontSize = 13.sp, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal)
        }
        if (layout == "deck") {
            Column(
                Modifier
                    .width(84.dp)
                    .glassSurface(palette, palette.style.cardRadius, active = selected)
                    .clickable(role = Role.Tab) { select(topic.id) }
                    .padding(vertical = 10.dp, horizontal = 8.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                TopicIconView(topic.icon, 24.dp)
                name()
            }
        } else {
            val border = when {
                selected -> BorderStroke(2.dp, if (layout == "mosaic") palette.textPrimary else palette.accent)
                layout == "mosaic" -> null
                else -> BorderStroke(1.dp, palette.borderSubtle)
            }
            Surface(
                selected = selected, onClick = { select(topic.id) }, color = color,
                shape = shape, border = border,
            ) {
                if (vertical) {
                    Column(
                        Modifier.width(100.dp).padding(8.dp),
                        horizontalAlignment = Alignment.Start,
                    ) {
                        TopicIconView(topic.icon, 24.dp)
                        name()
                    }
                } else {
                    Row(
                        Modifier.widthIn(max = 200.dp).heightIn(min = 44.dp).padding(horizontal = 12.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        TopicIconView(topic.icon, 19.dp)
                        name()
                    }
                }
            }
        }
    }
    if (layout == "wrap") {
        FlowRow(horizontalArrangement = gap, verticalArrangement = gap) {
            topics.forEachIndexed { index, topic -> filter(index, topic) }
        }
    } else {
        LazyRow(Modifier.fillMaxWidth(), horizontalArrangement = gap) {
            itemsIndexed(topics, key = { _, topic -> topic.id }) { index, topic -> filter(index, topic) }
        }
    }
}
