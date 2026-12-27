package com.simorgh.vpn.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.simorgh.vpn.App
import com.simorgh.vpn.R
import com.simorgh.vpn.Status
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The connect control: a slider that always runs left to right.
 *  - not connected: drag the (hollow, grey) knob to the right, or tap the "Connect" end
 *  - connecting: one tap anywhere cancels
 *  - connected: one tap anywhere disconnects
 */
@Composable
fun ConnectSlider(st: Status, animate: Boolean, modifier: Modifier = Modifier) {
    val c = pal
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    val density = LocalDensity.current
    val idle = st.state == "disconnected"
    val on = st.connected
    val busy = st.busy
    val idleNow by rememberUpdatedState(idle)
    val progress = remember { Animatable(if (idle) 0f else 1f) }
    var dragging by remember { mutableStateOf(false) }
    var trackBounds by remember { mutableStateOf(Rect.Zero) }
    val spec: AnimationSpec<Float> = if (animate) spring(dampingRatio = 0.82f, stiffness = 380f) else snap()

    // the knob follows the real connection state
    LaunchedEffect(st.state, st.errorCode) {
        if (!dragging) progress.animateTo(if (st.state == "connected" || st.state == "connecting") 1f else 0f, spec)
    }
    LaunchedEffect(idle, trackBounds) { if (!idle && trackBounds != Rect.Zero) Ui.powerBounds = trackBounds }

    fun start() {
        if (App.profiles.isEmpty()) {
            scope.launch { progress.animateTo(0f, spec) }
            Ui.showAdd()
            return
        }
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        App.connect(null)
        // if nothing started (for example an unsupported config), the knob goes back
        scope.launch {
            delay(350)
            if (App.status.state == "disconnected" && !dragging) progress.animateTo(0f, spec)
        }
    }

    fun stop() {
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        App.disconnect()
    }

    val bgStart by animateColorAsState(if (on) Color(0xFF0F9A70) else c.surface, tween(350), label = "bg1")
    val bgEnd by animateColorAsState(if (on) Color(0xFF1FCE93) else c.surface2, tween(350), label = "bg2")
    val border by animateColorAsState(if (on) Color(0xFF5BF0BD).copy(alpha = 0.5f) else if (busy) c.amber.copy(alpha = 0.5f) else c.line2, tween(300), label = "border")
    val still = remember { mutableFloatStateOf(0f) }
    val clock: State<Float> = if (animate && (busy || idle)) rememberInfiniteTransition(label = "slider").animateFloat(0f, 1f, infiniteRepeatable(tween(1200, easing = LinearEasing), RepeatMode.Restart), label = "t") else still

    val pad = 6.dp
    val knob = 52.dp
    val pill = 96.dp
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        BoxWithConstraints(
            modifier.fillMaxWidth().height(64.dp)
                .onGloballyPositioned { trackBounds = it.boundsInWindow(); Ui.sliderBounds = trackBounds; if (!idleNow) Ui.powerBounds = trackBounds }
                .clip(CircleShape).background(Brush.horizontalGradient(listOf(bgStart, bgEnd))).border(1.dp, border, CircleShape)
        ) {
            val maxPx = with(density) { (maxWidth - knob - pad * 2).toPx() }.coerceAtLeast(1f)
            val p = progress.value
            val x = pad + with(density) { (maxPx * p).toDp() }
            val drag = rememberDraggableState { delta -> scope.launch { progress.snapTo((progress.value + delta / maxPx).coerceIn(0f, 1f)) } }
            Box(
                Modifier.fillMaxSize()
                    .draggable(
                        state = drag, orientation = Orientation.Horizontal, enabled = idle,
                        onDragStarted = { dragging = true },
                        onDragStopped = {
                            dragging = false
                            if (progress.value > 0.6f) start() else progress.animateTo(0f, spec)
                        }
                    )
                    .then(if (idle) Modifier else Modifier.clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { stop() })
            ) {
                if (idle) {
                    // colour grows behind the knob while it is dragged
                    if (p > 0.01f) Box(Modifier.fillMaxHeight().width(x + knob + pad).clip(CircleShape).background(Brush.horizontalGradient(listOf(c.green.copy(alpha = 0.05f), c.green.copy(alpha = 0.15f + 0.55f * p)))))
                    Row(
                        Modifier.fillMaxSize().padding(start = pad + knob + 8.dp, end = pill + pad + 6.dp).alpha((1f - p * 4f).coerceIn(0f, 1f)),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        val lit = if (animate) (clock.value * 3f).toInt().coerceIn(0, 2) else 2
                        Row(horizontalArrangement = Arrangement.spacedBy((-6).dp)) {
                            for (i in 0..2) Ic(R.drawable.ic_l_chevron_right, c.muted, 18.dp, Modifier.alpha(if (i == lit) 1f else 0.35f))
                        }
                        Txt(tr("swipe_hint"), Modifier.weight(1f), size = 13.sp, color = c.muted, weight = FontWeight.Medium, maxLines = 1, align = TextAlign.Center)
                    }
                    if (p > 0.6f) Txt(tr("release_hint"), Modifier.align(Alignment.CenterEnd).padding(end = 18.dp).alpha(if (p > 0.85f) 0f else 1f), size = 13.sp, color = c.greenText, weight = FontWeight.SemiBold, maxLines = 1, align = TextAlign.Center)
                    Box(
                        Modifier.align(Alignment.CenterEnd).padding(pad + 1.dp).width(pill).fillMaxHeight().alpha((1f - p * 2.2f).coerceIn(0f, 1f))
                            .onGloballyPositioned { if (idleNow) Ui.powerBounds = it.boundsInWindow() }
                            .clip(CircleShape).background(c.primarySoft).border(1.dp, c.primary.copy(alpha = 0.4f), CircleShape).clickable { start() },
                        contentAlignment = Alignment.Center
                    ) { Txt(tr("connect_btn"), size = 15.sp, color = c.primary, weight = FontWeight.Bold, maxLines = 1, align = TextAlign.Center) }
                } else {
                    val fg = if (on) Color.White else c.amberText
                    Column(Modifier.fillMaxSize().padding(start = 18.dp, end = knob + pad + 10.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                        Txt(tr(when (st.state) { "connected" -> "connected"; "connecting" -> "connecting"; else -> "disconnecting" }), size = 15.sp, color = fg, weight = FontWeight.Bold, maxLines = 1, align = TextAlign.Center, lineHeight = 21.sp)
                        if (st.state != "disconnecting") Txt(tr(if (on) "tap_to_disconnect" else "tap_to_cancel"), size = 11.sp, color = fg.copy(alpha = 0.8f), maxLines = 1, align = TextAlign.Center, lineHeight = 16.sp)
                    }
                }
                // the knob
                val teal = lerp(c.muted, c.green, p)
                Box(Modifier.align(Alignment.CenterStart).offset(x = x).size(knob), contentAlignment = Alignment.Center) {
                    Canvas(Modifier.fillMaxSize()) {
                        val r = size.minDimension / 2
                        val centre = Offset(size.width / 2, size.height / 2)
                        when {
                            on -> { drawCircle(Color.White.copy(alpha = 0.25f), r + 3.dp.toPx(), centre); drawCircle(Color.White, r, centre) }
                            busy -> {
                                drawCircle(c.surface3, r, centre)
                                val rr = r - 2.dp.toPx()
                                drawArc(c.amber, startAngle = clock.value * 360f, sweepAngle = 100f, useCenter = false, topLeft = Offset(centre.x - rr, centre.y - rr), size = Size(rr * 2, rr * 2), style = Stroke(3.dp.toPx(), cap = StrokeCap.Round))
                            }
                            else -> {
                                // hollow and quiet at rest; fills with colour as it is dragged
                                drawCircle(teal.copy(alpha = p * 0.9f), r, centre)
                                drawCircle(teal.copy(alpha = 0.55f + 0.45f * p), r - 1.dp.toPx(), centre, style = Stroke(2.dp.toPx()))
                            }
                        }
                    }
                    Ic(R.drawable.ic_l_power, if (on) Color(0xFF0F9A70) else if (busy) c.amberText else lerp(c.muted, Color.White, p), 24.dp)
                }
            }
        }
    }
}
