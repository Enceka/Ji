package app.ji.ui

import android.app.ActivityManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.os.Build
import android.os.PowerManager
import androidx.annotation.RequiresApi
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt

@Composable
internal fun GlassBackground(palette: JiPalette) {
    val colors = if (palette.isDark) palette.style.dark else palette.style.light
    fun tone(name: String) = Color(android.graphics.Color.parseColor(colors.getString(name)))
    val sky = tone("sky")
    val lagoon = tone("lagoon")
    val twilight = tone("twilight")
    Spacer(Modifier.fillMaxSize().drawWithCache {
        // The glows change only on resize or theme change. Cache one texel per 8 × 8 pixels.
        val image = ImageBitmap((size.width / 8).toInt().coerceAtLeast(1), (size.height / 8).toInt().coerceAtLeast(1))
        val bounds = Size(image.width.toFloat(), image.height.toFloat())
        CanvasDrawScope().draw(this, layoutDirection, Canvas(image), bounds) {
            fun glow(color: Color, x: Float, y: Float, radius: Float) {
                drawRect(Brush.radialGradient(
                    listOf(color, color.copy(alpha = 0f)),
                    Offset(size.width * x, size.height * y), size.minDimension * radius,
                ))
            }
            // Supply an opaque base for the shader even between glows.
            drawRect(palette.bgApp)
            glow(sky, 0.82f, 0.18f, 0.72f)
            glow(lagoon, 0.02f, 0.37f, 0.65f)
            glow(twilight, 0.94f, 0.82f, 0.78f)
        }
        val viewport = IntSize(size.width.toInt(), size.height.toInt())
        onDrawBehind { drawImage(image, dstSize = viewport) }
    })
}

// Small controls use a cached curved rim and a local reflection at the point of contact.
@Composable
internal fun GlassButton(
    palette: JiPalette,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    caption: @Composable () -> Unit = {},
    content: @Composable BoxScope.() -> Unit,
) {
    val source = remember { MutableInteractionSource() }
    var touch by remember { mutableStateOf<Offset?>(null) }
    var controlWidth by remember { mutableIntStateOf(0) }
    LaunchedEffect(source) {
        source.interactions.collect { interaction ->
            when (interaction) {
                is PressInteraction.Press -> touch = interaction.pressPosition
                is PressInteraction.Cancel, is PressInteraction.Release -> touch = null
            }
        }
    }
    val pressure by animateFloatAsState(if (touch == null) 0f else 1f, spring(0.65f, 780f), label = "press")
    Column(
        modifier.onSizeChanged { controlWidth = it.width }
            .clickable(source, indication = null, role = Role.Button, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        val tint = palette.bgSurface
        val edge = Brush.linearGradient(listOf(
            Color.White.copy(alpha = 0.98f), Color.White.copy(alpha = 0.08f),
            Color.Black.copy(alpha = 0.08f), Color.White.copy(alpha = 0.65f),
        ))
        Box(
            Modifier.size(56.dp).graphicsLayer {
                scaleX = 1f + pressure * 0.06f
                scaleY = 1f - pressure * 0.04f
            }.clip(CircleShape).drawWithCache {
                val bowl = Brush.radialGradient(
                    0f to tint.copy(alpha = 0.10f),
                    0.76f to tint.copy(alpha = 0.16f),
                    0.90f to Color.Black.copy(alpha = 0.045f),
                    1f to Color.White.copy(alpha = 0.26f),
                    radius = size.minDimension / 2,
                )
                val shine = Brush.radialGradient(
                    listOf(Color.White.copy(alpha = if (palette.isDark) 0.32f else 0.7f), Color.Transparent),
                    center = Offset(size.width * 0.30f, 0f), radius = size.width * 0.6f,
                )
                val reflection = Brush.radialGradient(
                    0.65f to Color.Transparent,
                    0.88f to Color.White.copy(alpha = if (palette.isDark) 0.11f else 0.46f),
                    1f to Color.Transparent,
                    center = Offset(size.width * 0.39f, size.height * 0.31f),
                    radius = size.width * 0.71f,
                )
                onDrawBehind {
                    drawRect(bowl)
                    drawRect(shine)
                    drawRect(reflection)
                    touch?.let { point ->
                        val localX = if (point.isSpecified) point.x - (controlWidth - size.width) / 2 else size.width / 2
                        val localY = if (point.isSpecified) point.y else size.height / 2
                        val center = Offset(localX.coerceIn(0f, size.width), localY.coerceIn(0f, size.height))
                        drawRect(Brush.radialGradient(listOf(Color.White, Color.Transparent), center, size.width),
                            alpha = pressure * 0.4f)
                    }
                }
            }.border(1.dp, edge, CircleShape),
            contentAlignment = Alignment.Center,
            content = content,
        )
        caption()
    }
}

@Composable
internal fun rememberGlassSource(enabled: Boolean): GraphicsLayer? {
    if (!enabled || Build.VERSION.SDK_INT < 31) return null
    val context = LocalContext.current
    val lowMemory = remember(context) { context.getSystemService(ActivityManager::class.java).isLowRamDevice }
    if (lowMemory) return null
    val power = remember(context) { context.getSystemService(PowerManager::class.java) }
    val saving by produceState(power.isPowerSaveMode, context) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                value = power.isPowerSaveMode
            }
        }
        context.registerReceiver(receiver, IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED))
        awaitDispose { context.unregisterReceiver(receiver) }
    }
    if (saving) return null
    return rememberGraphicsLayer()
}

internal fun Modifier.captureGlass(source: GraphicsLayer?): Modifier {
    if (source == null) return this
    return drawWithContent {
        source.record { this@drawWithContent.drawContent() }
        drawLayer(source)
    }
}

// Clip the shadow out of the transparent surface, including on older Android renderers.
private fun Modifier.dockShadow() = drawWithCache {
    val capsule = RoundRect(Rect(Offset.Zero, size), CornerRadius(size.height / 2))
    val mask = Path().apply { addRoundRect(capsule) }
    val step = 1.5.dp.toPx()
    val offset = Offset(0f, 4.dp.toPx())
    onDrawBehind {
        clipPath(mask, ClipOp.Difference) {
            for (i in 1..6) {
                val spread = step * i
                drawRoundRect(
                    Color.Black.copy(alpha = 0.011f), offset - Offset(spread, spread),
                    Size(size.width + 2 * spread, size.height + 2 * spread),
                    CornerRadius(size.height / 2 + spread),
                )
            }
        }
    }
}

@Composable
internal fun GlassDock(
    backdrop: GraphicsLayer?,
    palette: JiPalette,
    current: Int,
    modifier: Modifier,
    select: (Int) -> Unit,
) {
    var drag by remember { mutableStateOf<Float?>(null) }
    val last = tabLabels.lastIndex.toFloat()
    val position by animateFloatAsState(
        drag ?: current.toFloat(), if (drag == null) spring(0.73f, 470f) else snap(), label = "tab",
    )
    val pressure by animateFloatAsState(if (drag == null) 0f else 1f, spring(0.7f, 680f), label = "drag")
    val lens = if (backdrop != null && Build.VERSION.SDK_INT >= 31) {
        Modifier.dockLens(backdrop, palette, { position.coerceIn(0f, last) }, { pressure })
    } else Modifier.background(palette.bgSurface.copy(alpha = 0.96f))
    Row(
        modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)
            .dockShadow().clip(CircleShape)
            .then(lens)
            .border(1.dp, Brush.linearGradient(listOf(Color.White.copy(alpha = 0.76f),
                Color.Transparent, Color.White.copy(alpha = 0.42f))), CircleShape)
            .padding(5.dp)
            .drawWithCache {
                val width = size.width / tabLabels.size
                val corner = CornerRadius(size.height / 2)
                onDrawBehind {
                    val stretch = pressure * 5.dp.toPx()
                    val left = width * position.coerceIn(0f, last) - stretch
                    val tint = if (palette.isDark) Color.White else palette.accent
                    drawRoundRect(tint.copy(alpha = if (palette.isDark) 0.15f else 0.13f),
                        Offset(left, 0f), Size(width + 2 * stretch, size.height), corner)
                }
            }
            .selectableGroup()
            .pointerInput(Unit) {
                fun index(x: Float) = (x * tabLabels.size / size.width - 0.5f).coerceIn(0f, last)
                detectHorizontalDragGestures(
                    onDragStart = { drag = index(it.x) },
                    onDragCancel = { drag = null },
                    onDragEnd = {
                        drag?.let { select(it.roundToInt()) }
                        drag = null
                    },
                    onHorizontalDrag = { change, _ ->
                        change.consume()
                        drag = index(change.position.x)
                    },
                )
            },
    ) {
        tabLabels.forEachIndexed { index, label ->
            val active = (drag?.roundToInt() ?: current) == index
            val ink = if (active) palette.accentText else palette.textPrimary
            Column(
                Modifier.weight(1f).heightIn(min = 52.dp).clip(CircleShape)
                    .selectable(selected = index == current, role = Role.Tab, onClick = { select(index) }),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                TabSymbol(index, ink)
                Text(label, fontSize = 11.sp, lineHeight = 16.sp, color = ink, maxLines = 1,
                    fontWeight = if (active) FontWeight.Bold else FontWeight.Medium)
            }
        }
    }
}

@Composable
private fun TabSymbol(index: Int, ink: Color) {
    Canvas(Modifier.size(23.dp)) {
        val stroke = Stroke(1.8f, cap = StrokeCap.Round)
        fun line(x: Float, y: Float, endX: Float, endY: Float) =
            drawLine(ink, Offset(x, y), Offset(endX, endY), stroke.width, StrokeCap.Round)
        scale(size.width / 24f, pivot = Offset.Zero) {
            when (index) {
                0 -> {
                    drawRoundRect(ink, Offset(4f, 3f), Size(16f, 18f), CornerRadius(4f), style = stroke)
                    line(8f, 9f, 16f, 9f)
                    line(8f, 14f, 13f, 14f)
                }
                1 -> {
                    drawRoundRect(ink, Offset(3f, 5f), Size(18f, 16f), CornerRadius(4f), style = stroke)
                    line(4f, 10f, 20f, 10f)
                    line(8f, 3f, 8f, 7f)
                    line(16f, 3f, 16f, 7f)
                    drawCircle(ink, 1.6f, Offset(9f, 15f))
                }
                2 -> {
                    line(5f, 19f, 5f, 12f)
                    line(12f, 19f, 12f, 4f)
                    line(19f, 19f, 19f, 8f)
                }
                else -> {
                    line(3f, 8f, 21f, 8f)
                    line(3f, 16f, 21f, 16f)
                    drawCircle(ink, 3f, Offset(9f, 8f))
                    drawCircle(ink, 3f, Offset(16f, 16f))
                }
            }
        }
    }
}

// Both siblings share bottom-center alignment. Sample a guard band so blur never clamps at the rim.
@RequiresApi(31)
@Composable
private fun Modifier.dockLens(
    source: GraphicsLayer,
    palette: JiPalette,
    position: () -> Float,
    pressure: () -> Float,
): Modifier {
    val layer = rememberGraphicsLayer()
    val shader = if (Build.VERSION.SDK_INT >= 33) remember {
        try {
            dockShader()
        } catch (error: IllegalArgumentException) {
            android.util.Log.w("GlassDock", "Shader unavailable", error)
            null
        }
    } else null
    return drawWithCache {
        // Only the blurred backdrop needs sampling. Text and symbols stay at display resolution.
        val sampling = 0.5f
        val margin = 10.dp.toPx()
        val buffer = IntSize(
            ((size.width + 2 * margin) * sampling).roundToInt(),
            ((size.height + 2 * margin) * sampling).roundToInt(),
        )
        val radius = 3.dp.toPx() * sampling
        val blur = RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP)
        if (Build.VERSION.SDK_INT >= 33 && shader != null) {
            shader.setFloatUniform("extent", size.width * sampling, size.height * sampling)
            shader.setFloatUniform("margin", margin * sampling)
            shader.setFloatUniform("inset", 5.dp.toPx() * sampling)
            shader.setFloatUniform("dark", if (palette.isDark) 1f else 0f)
        }
        layer.renderEffect = blur.asComposeRenderEffect()
        var previousPosition = Float.NaN
        var previousPressure = Float.NaN
        onDrawBehind {
            val x = position()
            val press = pressure()
            if (Build.VERSION.SDK_INT >= 33 && shader != null && (x != previousPosition || press != previousPressure)) {
                shader.setFloatUniform("tab", x, press)
                val refraction = RenderEffect.createRuntimeShaderEffect(shader, "page")
                layer.renderEffect = RenderEffect.createChainEffect(refraction, blur).asComposeRenderEffect()
                previousPosition = x
                previousPressure = press
            }
            val left = (size.width - source.size.width) / 2 + margin
            val top = size.height + 12.dp.toPx() - source.size.height + margin
            layer.record(size = buffer) {
                scale(sampling, pivot = Offset.Zero) {
                    translate(left, top) { drawLayer(source) }
                }
            }
            translate(-margin, -margin) {
                scale(1f / sampling, pivot = Offset.Zero) { drawLayer(layer) }
            }
            if (shader == null) drawRect(palette.bgSurface.copy(alpha = 0.5f))
        }
    }
}

@RequiresApi(33)
private fun dockShader() = RuntimeShader(
    """
    uniform shader page;
    uniform float2 extent;
    uniform float2 tab;
    uniform float margin;
    uniform float inset;
    uniform float dark;

    // A flat middle joins a convex quartic profile, with a narrow reflection on the bevel.
    float3 lens(float2 point, float2 halfSize, float width) {
        float radius = halfSize.y;
        float2 axis = float2(clamp(point.x, radius - halfSize.x, halfSize.x - radius), 0.);
        float2 delta = point - axis;
        float d = length(delta);
        float t = clamp(1. - (radius - d) / width, 0., 1.);
        float cube = t*t*t;
        float profile = max(0., 1. - cube*t);
        float bend = cube * inversesqrt(profile * sqrt(profile) + cube*cube);
        return float3(delta / max(d, 0.001) * bend, t);
    }

    half4 main(float2 pixel) {
        float2 p = pixel - margin;
        float2 halfSize = extent * 0.5;
        float2 point = p - halfSize;
        float3 edge = lens(point, halfSize, inset * 2.6);
        float slot = (extent.x - inset * 2.) / 4.;
        float2 selected = float2(slot * (tab.x - 1.5), 0.);
        float2 cap = float2(slot * 0.5 + tab.y * inset, halfSize.y - inset);
        float3 bubble = lens(point - selected, cap, inset * 1.6);
        float inside = length(float2(max(abs(point.x - selected.x) - cap.x + cap.y, 0.), point.y));
        bubble *= 1. - smoothstep(cap.y - inset * 0.35, cap.y, inside);
        float2 offset = edge.xy * inset * 1.7 + bubble.xy * inset * (0.78 + tab.y);
        half3 color = page.eval(pixel - offset).rgb;
        half luma = dot(color, half3(0.2126, 0.7152, 0.0722));
        half3 tint = mix(half3(0.99, 1., 1.), half3(0.058, 0.075, 0.10), half(dark));
        half cover = mix(1. - luma, luma, half(dark));
        color = mix(color, tint, clamp(0.19 + cover * 0.82, 0.19, 0.89));
        float2 light = float2(-0.58, -0.81);
        float reflection = dot(edge.xy, light);
        float glint = max(reflection, -reflection * 0.7) * smoothstep(0.65, 1., edge.z);
        glint += max(0., dot(bubble.xy, light)) * (0.42 + tab.y * 0.38);
        color *= half(1. - 0.055 * edge.z * (1. - glint));
        return half4(mix(color, half3(1.), half(glint * 0.72)), 1.);
    }
    """.trimIndent(),
)
