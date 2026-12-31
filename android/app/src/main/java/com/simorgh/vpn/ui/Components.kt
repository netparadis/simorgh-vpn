package com.simorgh.vpn.ui

import android.content.Context
import android.graphics.BitmapFactory
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.simorgh.vpn.R
import kotlinx.coroutines.delay

/**
 * Text in the app font. [ltr] is for technical strings (addresses, protocol names, numbers with
 * units): they keep their left-to-right order but still sit at the start of an RTL row.
 */
@Composable
fun Txt(
    text: String, modifier: Modifier = Modifier, size: TextUnit = 14.sp, color: Color = pal.text, weight: FontWeight = FontWeight.Normal,
    maxLines: Int = Int.MAX_VALUE, ltr: Boolean = false, align: TextAlign? = null, mono: Boolean = false, lineHeight: TextUnit = TextUnit.Unspecified
) {
    val rtl = isRtl
    Text(
        text = text, modifier = modifier, color = color, maxLines = maxLines, overflow = TextOverflow.Ellipsis, softWrap = maxLines != 1,
        style = TextStyle(
            fontSize = size, fontWeight = weight, fontFamily = if (mono) FontFamily.Monospace else Vazir,
            lineHeight = if (lineHeight != TextUnit.Unspecified) lineHeight else size * 1.55f,
            textDirection = if (ltr) TextDirection.Ltr else if (rtl && text.any { it in '\u0621'..'\u06D3' && it !in '\u0660'..'\u066D' }) TextDirection.Rtl else TextDirection.Content,
            // physical alignment: a Latin-only string in a Persian screen still starts at the right edge
            textAlign = align ?: if (rtl) TextAlign.Right else TextAlign.Left
        )
    )
}

@Composable
fun Ic(id: Int, tint: Color = pal.text2, size: Dp = 20.dp, modifier: Modifier = Modifier) {
    Icon(painter = painterResource(id), contentDescription = null, tint = tint, modifier = modifier.size(size))
}

/**
 * A value with its unit ("2.8 Mbps"): always laid out left to right, but placed at the
 * start of the row in the current layout direction.
 */
@Composable
fun ValueUnit(value: String, unit: String, valueSize: TextUnit, unitSize: TextUnit, color: Color = pal.text, unitColor: Color = pal.muted, modifier: Modifier = Modifier) {
    Row(modifier, horizontalArrangement = Arrangement.Start) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            Row(verticalAlignment = Alignment.Bottom) {
                Txt(value, size = valueSize, weight = FontWeight.Bold, color = color, maxLines = 1, ltr = true, align = TextAlign.Left)
                Spacer(Modifier.width(5.dp))
                Txt(unit, size = unitSize, color = unitColor, maxLines = 1, ltr = true, align = TextAlign.Left, modifier = Modifier.padding(bottom = (valueSize.value * 0.16f).dp))
            }
        }
    }
}

/** Chevron pointing "forward" in the current layout direction. */
@Composable
fun Forward(tint: Color = pal.muted, size: Dp = 18.dp) = Ic(if (isRtl) R.drawable.ic_l_chevron_left else R.drawable.ic_l_chevron_right, tint, size)

object Flags {
    private val cache = HashMap<String, ImageBitmap?>()

    @Synchronized
    fun get(ctx: Context, code: String?): ImageBitmap? {
        val k = (code ?: "").lowercase()
        if (k.length != 2) return null
        if (cache.containsKey(k)) return cache[k]
        val bmp = try { ctx.assets.open("flags/$k.png").use { BitmapFactory.decodeStream(it) }?.asImageBitmap() } catch (e: Exception) { null }
        cache[k] = bmp
        return bmp
    }
}

@Composable
fun Flag(code: String?, size: Dp, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    val bmp = remember(code) { Flags.get(ctx, code) }
    Box(modifier.size(size).clip(CircleShape).background(pal.surface3), contentAlignment = Alignment.Center) {
        if (bmp != null) Image(bitmap = bmp, contentDescription = code, contentScale = ContentScale.Crop, modifier = Modifier.size(size))
        else Ic(R.drawable.ic_l_globe, pal.muted, size * 0.5f)
    }
}

@Composable
fun Card(modifier: Modifier = Modifier, color: Color = pal.surface, radius: Dp = 18.dp, onClick: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(radius)
    var m = modifier.clip(shape).background(color).border(1.dp, pal.line, shape)
    if (onClick != null) m = m.clickable(onClick = onClick)
    Column(m, content = content)
}

/** A choice between a few short options, all visible at once. */
@Composable
fun Segmented(options: List<Pair<String, String>>, current: String, modifier: Modifier = Modifier, onPick: (String) -> Unit) {
    Row(modifier.fillMaxWidth().clip(RoundedCornerShape(13.dp)).background(pal.surface2).padding(4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        for ((id, label) in options) {
            val on = id == current
            Box(Modifier.weight(1f).height(36.dp).clip(RoundedCornerShape(10.dp)).background(if (on) pal.primary else Color.Transparent).clickable { onPick(id) }, contentAlignment = Alignment.Center) {
                Txt(label, size = 13.sp, weight = if (on) FontWeight.SemiBold else FontWeight.Medium, color = if (on) Color.White else pal.text2, maxLines = 1, align = TextAlign.Center)
            }
        }
    }
}

@Composable
fun IconBtn(icon: Int, onClick: () -> Unit, modifier: Modifier = Modifier, tint: Color = pal.text2, bg: Color = pal.surface2, size: Dp = 40.dp) {
    Box(modifier.size(size).clip(CircleShape).background(bg).border(1.dp, pal.line, CircleShape).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Ic(icon, tint, size * 0.46f)
    }
}

@Composable
fun Btn(
    text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: Int? = null, primary: Boolean = true, danger: Boolean = false,
    enabled: Boolean = true, loading: Boolean = false, height: Dp = 48.dp
) {
    val bg = when { danger -> pal.redSoft; primary -> pal.primaryStrong; else -> pal.surface2 }
    val fg = when { danger -> pal.redText; primary -> Color.White; else -> pal.text }
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier.height(height).clip(shape).background(bg).then(if (primary || danger) Modifier else Modifier.border(1.dp, pal.line2, shape))
            .alpha(if (enabled) 1f else 0.5f).clickable(enabled = enabled && !loading, onClick = onClick).padding(horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center
    ) {
        if (loading) CircularProgressIndicator(Modifier.size(18.dp), color = fg, strokeWidth = 2.dp)
        else if (icon != null) Ic(icon, fg, 18.dp)
        if (loading || icon != null) Spacer(Modifier.width(8.dp))
        Txt(text, color = fg, weight = FontWeight.SemiBold, size = 14.sp, maxLines = 1)
    }
}

@Composable
fun Chip(text: String, fg: Color, bg: Color, modifier: Modifier = Modifier, ltr: Boolean = false) {
    Box(modifier.clip(RoundedCornerShape(8.dp)).background(bg).padding(horizontal = 8.dp, vertical = 2.dp)) {
        Txt(text, size = 11.sp, color = fg, weight = FontWeight.SemiBold, maxLines = 1, ltr = ltr, align = TextAlign.Center)
    }
}

/** Latency badge: green / amber / red by value, a spinner while the test runs. */
@Composable
fun PingBadge(ms: Int?, running: Boolean, modifier: Modifier = Modifier) {
    val lang = LocalLang.current
    if (running) {
        Box(modifier.size(22.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(14.dp), color = pal.primary, strokeWidth = 2.dp) }
        return
    }
    if (ms == null) return
    when {
        ms == -2 -> Chip(tr("unsupported"), pal.muted, pal.surface3, modifier)
        ms <= 0 -> Chip(tr("timeout"), pal.redText, pal.redSoft, modifier)
        else -> {
            val (fg, bg) = when { ms < 600 -> pal.greenText to pal.greenSoft; ms < 1500 -> pal.amberText to pal.amberSoft; else -> pal.redText to pal.redSoft }
            Chip(com.simorgh.vpn.core.Fmt.int(ms.toLong(), lang) + " ms", fg, bg, modifier, ltr = true)
        }
    }
}

@Composable
fun Toggle(checked: Boolean, onChange: (Boolean) -> Unit, enabled: Boolean = true) {
    val track by animateColorAsState(if (checked) pal.primaryStrong else pal.surface3, tween(180), label = "track")
    val x by animateDpAsState(if (checked) 20.dp else 0.dp, tween(180), label = "thumb")
    Box(
        Modifier.width(46.dp).height(26.dp).clip(CircleShape).background(track).alpha(if (enabled) 1f else 0.5f)
            .clickable(enabled = enabled, interactionSource = remember { MutableInteractionSource() }, indication = null) { onChange(!checked) }.padding(3.dp)
    ) {
        Box(Modifier.offset(x = x).size(20.dp).clip(CircleShape).background(Color.White).align(Alignment.CenterStart))
    }
}

@Composable
fun Radio(selected: Boolean) {
    Box(Modifier.size(22.dp).clip(CircleShape).border(2.dp, if (selected) pal.primary else pal.line2, CircleShape), contentAlignment = Alignment.Center) {
        if (selected) Box(Modifier.size(11.dp).clip(CircleShape).background(pal.primary))
    }
}

@Composable
fun Check(checked: Boolean) {
    val shape = RoundedCornerShape(7.dp)
    Box(Modifier.size(22.dp).clip(shape).background(if (checked) pal.primaryStrong else Color.Transparent).border(2.dp, if (checked) pal.primaryStrong else pal.line2, shape), contentAlignment = Alignment.Center) {
        if (checked) Ic(R.drawable.ic_l_check, Color.White, 15.dp)
    }
}

@Composable
fun Field(
    value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier, placeholder: String = "", singleLine: Boolean = true, ltr: Boolean = false,
    minLines: Int = 1, maxLines: Int = if (singleLine) 1 else 8, leading: Int? = null, mono: Boolean = false, number: Boolean = false,
    uri: Boolean = false, onDone: (() -> Unit)? = null, trailing: (@Composable () -> Unit)? = null
) {
    val shape = RoundedCornerShape(14.dp)
    val rtl = isRtl
    val style = TextStyle(
        color = pal.text, fontSize = if (mono) 12.5.sp else 14.sp, fontFamily = if (mono) FontFamily.Monospace else Vazir, lineHeight = if (mono) 18.sp else 22.sp,
        textDirection = if (ltr) TextDirection.Ltr else TextDirection.Content, textAlign = if (ltr && rtl) TextAlign.Left else TextAlign.Start
    )
    BasicTextField(
        value = value, onValueChange = onChange, singleLine = singleLine, minLines = minLines, maxLines = maxLines, textStyle = style, cursorBrush = SolidColor(pal.primary),
        keyboardOptions = KeyboardOptions(keyboardType = if (number) KeyboardType.Number else if (uri) KeyboardType.Uri else KeyboardType.Text, imeAction = if (singleLine) ImeAction.Done else ImeAction.Default),
        keyboardActions = if (onDone != null) KeyboardActions(onDone = { onDone() }) else KeyboardActions.Default,
        modifier = modifier.fillMaxWidth(),
        decorationBox = { inner ->
            Row(
                Modifier.clip(shape).background(pal.surface2).border(1.dp, pal.line2, shape).heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = if (singleLine) Alignment.CenterVertically else Alignment.Top
            ) {
                if (leading != null) { Ic(leading, pal.muted, 18.dp); Spacer(Modifier.width(10.dp)) }
                Box(Modifier.weight(1f)) {
                    if (value.isEmpty()) Txt(placeholder, color = pal.muted, size = style.fontSize, maxLines = if (singleLine) 1 else 3, ltr = ltr, align = if (ltr) TextAlign.Left else null)
                    inner()
                }
                if (trailing != null) { Spacer(Modifier.width(8.dp)); trailing() }
            }
        }
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Sheet(title: String, onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onClose, sheetState = state, containerColor = pal.surface, scrimColor = pal.scrim,
        shape = RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp),
        dragHandle = { Box(Modifier.padding(top = 10.dp, bottom = 6.dp).width(38.dp).height(4.dp).clip(CircleShape).background(pal.line2)) }
    ) {
        Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(start = 18.dp, end = 18.dp, bottom = 18.dp)) {
            if (title.isNotEmpty()) {
                Txt(title, size = 17.sp, weight = FontWeight.Bold, modifier = Modifier.padding(vertical = 8.dp))
                Spacer(Modifier.height(6.dp))
            }
            content()
        }
    }
}

/** One row of an action sheet. */
@Composable
fun SheetAction(icon: Int, text: String, danger: Boolean = false, sub: String = "", onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable(onClick = onClick).padding(horizontal = 8.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(if (danger) pal.redSoft else pal.surface2), contentAlignment = Alignment.Center) { Ic(icon, if (danger) pal.redText else pal.primary, 18.dp) }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Txt(text, color = if (danger) pal.redText else pal.text, weight = FontWeight.Medium, maxLines = 1)
            if (sub.isNotEmpty()) Txt(sub, size = 12.sp, color = pal.muted, maxLines = 2)
        }
    }
}

@Composable
fun Confirm(title: String, text: String, confirm: String, danger: Boolean = true, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss, containerColor = pal.surface, shape = RoundedCornerShape(24.dp),
        title = { Txt(title, size = 17.sp, weight = FontWeight.Bold) },
        text = { Txt(text, color = pal.text2, size = 14.sp) },
        confirmButton = { Btn(confirm, { onDismiss(); onConfirm() }, danger = danger, primary = !danger, height = 42.dp) },
        dismissButton = { Btn(tr("cancel"), onDismiss, primary = false, height = 42.dp) }
    )
}

@Composable
fun Empty(icon: Int, title: String, text: String, modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null) {
    Column(modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 36.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(72.dp).clip(CircleShape).background(pal.primarySoft), contentAlignment = Alignment.Center) { Ic(icon, pal.primary, 30.dp) }
        Spacer(Modifier.height(16.dp))
        Txt(title, size = 16.sp, weight = FontWeight.Bold, align = TextAlign.Center)
        Spacer(Modifier.height(6.dp))
        Txt(text, color = pal.muted, size = 13.sp, align = TextAlign.Center)
        if (action != null) { Spacer(Modifier.height(18.dp)); action() }
    }
}

/** Top bar of a page; the content below it starts under the status bar. */
@Composable
fun TopBar(title: String, onBack: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) {
    Row(Modifier.fillMaxWidth().statusBarsPadding().height(60.dp).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) {
            IconBtn(if (isRtl) R.drawable.ic_l_chevron_right else R.drawable.ic_l_chevron_left, onBack)
            Spacer(Modifier.width(12.dp))
        }
        Txt(title, size = 20.sp, weight = FontWeight.Bold, maxLines = 1, modifier = Modifier.weight(1f))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), content = actions)
    }
}

// ---------------------------------------------------------------- toasts
object Toasts {
    class Item(val id: Long, val text: String, val kind: String)

    var current by mutableStateOf<Item?>(null)
        private set

    /** @param kind ok | error | info */
    fun show(text: String, kind: String = "info") {
        current = Item(System.nanoTime(), text, kind)
    }

    fun clear(id: Long) {
        if (current?.id == id) current = null
    }
}

@Composable
fun BoxScope.ToastHost(bottomOffset: Dp) {
    val item = Toasts.current
    var last by remember { mutableStateOf<Toasts.Item?>(null) }
    if (item != null) last = item
    LaunchedEffect(item?.id) {
        if (item != null) { delay(if (item.kind == "error") 3800L else 2400L); Toasts.clear(item.id) }
    }
    AnimatedVisibility(
        visible = item != null, modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = bottomOffset, start = 20.dp, end = 20.dp),
        enter = fadeIn(tween(160)) + slideInVertically(tween(200)) { it / 2 }, exit = fadeOut(tween(160)) + slideOutVertically(tween(200)) { it / 2 }
    ) {
        val t = last ?: return@AnimatedVisibility
        val (fg, icon) = when (t.kind) { "ok" -> pal.greenText to R.drawable.ic_l_circle_check; "error" -> pal.redText to R.drawable.ic_l_triangle_alert; else -> pal.primary to R.drawable.ic_l_info }
        Row(
            Modifier.clip(RoundedCornerShape(16.dp)).background(pal.surface3).border(1.dp, pal.line2, RoundedCornerShape(16.dp)).clickable { Toasts.clear(t.id) }.padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Ic(icon, fg, 18.dp)
            Spacer(Modifier.width(10.dp))
            Txt(t.text, size = 13.sp, weight = FontWeight.Medium, maxLines = 3)
        }
    }
}

/** Fades content in once, when a page is first shown. */
@Composable
fun FadeIn(content: @Composable () -> Unit) {
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { shown = true }
    val a by animateFloatAsState(if (shown) 1f else 0f, tween(220), label = "fade")
    Box(Modifier.alpha(a)) { content() }
}
