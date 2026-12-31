package com.simorgh.vpn.ui

import android.content.Context
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PointMode
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import com.simorgh.vpn.core.Geo
import com.simorgh.vpn.core.Json
import com.simorgh.vpn.core.a
import com.simorgh.vpn.core.d
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Land of the world as a sparse grid of dots (lat/lon); group 3 marks "city lights". */
object MapData {
    class Dots(val lat: FloatArray, val lon: FloatArray, val group: ByteArray)

    private val CITIES = arrayOf(
        40.7 to -74.0, 34.0 to -118.0, 41.9 to -87.6, 29.8 to -95.4, 43.7 to -79.4, 19.4 to -99.1, -23.5 to -46.6, -34.6 to -58.4, 51.5 to -0.1, 48.9 to 2.3, 52.5 to 13.4, 50.1 to 8.7,
        52.4 to 4.9, 40.4 to -3.7, 41.9 to 12.5, 45.5 to 9.2, 59.3 to 18.1, 60.2 to 24.9, 55.8 to 37.6, 59.9 to 30.3, 50.4 to 30.5, 52.2 to 21.0, 48.2 to 16.4, 47.5 to 19.0, 44.4 to 26.1,
        41.0 to 29.0, 39.9 to 32.9, 35.7 to 51.4, 32.7 to 51.7, 38.1 to 46.3, 29.6 to 52.5, 36.3 to 59.6, 33.3 to 44.4, 24.7 to 46.7, 25.2 to 55.3, 30.0 to 31.2, 6.5 to 3.4, -1.3 to 36.8,
        -26.2 to 28.0, 28.6 to 77.2, 19.1 to 72.9, 12.9 to 77.6, 24.9 to 67.0, 23.8 to 90.4, 13.8 to 100.5, 1.35 to 103.8, -6.2 to 106.8, 14.6 to 121.0, 22.3 to 114.2, 31.2 to 121.5,
        39.9 to 116.4, 37.6 to 127.0, 35.7 to 139.7, 34.7 to 135.5, -33.9 to 151.2, -37.8 to 145.0, 40.2 to 44.5, 41.7 to 44.8, 40.4 to 49.9, 43.2 to 76.9
    )
    @Volatile private var cached: Dots? = null

    private fun hash(a: Int, b: Int): Float {
        var h = (a * 374761393 + b * 668265263) xor 0x5bd1e995
        h = (h xor (h ushr 13)) * 1274126177
        return ((h xor (h ushr 16)).toLong() and 0xFFFFFFFFL).toFloat() / 4294967295f
    }

    fun dots(ctx: Context): Dots {
        cached?.let { return it }
        val lat = ArrayList<Float>()
        val lon = ArrayList<Float>()
        val group = ArrayList<Byte>()
        try {
            val land = Json.parseObj(ctx.assets.open("map/land.json").bufferedReader().use { it.readText() })
            val step = land.d("step", 1.2)
            val top = land.d("top", 80.0)
            for ((r, row) in (land.a("rows") ?: emptyList<Any?>()).withIndex()) {
                val runs = (row as? List<*>)?.map { (it as Number).toInt() } ?: continue
                val la = top - r * step
                var i = 0
                if (r % 2 != 0) continue
                while (i + 1 < runs.size) {
                    for (j in 0 until runs[i + 1]) {
                        val ix = runs[i] + j
                        if (ix % 2 != 0) continue
                        val lo = -180 + ix * step
                        var lit = 0.0
                        for (c in CITIES) { val d = abs(c.first - la) + abs(c.second - lo) * 0.8; if (d < 3.2) lit = max(lit, 1 - d / 3.2) }
                        val h = hash(ix, r)
                        lat.add(la.toFloat()); lon.add(lo.toFloat())
                        val g = if (lit > 0.45 && h < 0.5) 3 else if (h < 0.34f) 0 else if (h < 0.67f) 1 else 2
                        group.add(g.toByte())
                    }
                    i += 2
                }
            }
        } catch (e: Exception) {
            com.simorgh.vpn.Logs.add("app", "map data: ${e.message}")
        }
        return Dots(lat.toFloatArray(), lon.toFloatArray(), group.toByteArray()).also { cached = it }
    }
}

private const val RAD = (Math.PI / 180.0).toFloat()

/** Orientation of the globe: the point (lat0, lon0) faces the viewer. */
private class Globe(lat0: Float, lon0: Float, val r: Float, val cx: Float, val cy: Float) {
    private val sin0 = sin(lat0 * RAD)
    private val cos0 = cos(lat0 * RAD)
    private val lon0r = lon0 * RAD

    /** Unit vector of a place in view space: x right, y up, z towards the viewer (z < 0 is the far side). */
    fun vec(lat: Float, lon: Float): FloatArray {
        val p = lat * RAD
        val dl = lon * RAD - lon0r
        val cp = cos(p)
        val sp = sin(p)
        val cd = cos(dl)
        return floatArrayOf(cp * sin(dl), cos0 * sp - sin0 * cp * cd, sin0 * sp + cos0 * cp * cd)
    }

    fun screen(v: FloatArray, lift: Float = 1f): Offset = Offset(cx + r * v[0] * lift, cy - r * v[1] * lift)
}

/**
 * Places the globe so that "you", the selected server and its flag pin sit inside the free band of
 * the screen (between the header and the connect button), whatever the screen size.
 */
private fun globe(w: Float, h: Float, d: Float, lon: Float, lat: Float, you: FloatArray, sel: FloatArray?, top: Float, bottom: Float, pinH: Float): Globe {
    val t = if (top > 0f) top else h * 0.16f
    val b = if (bottom > t + 40 * d) bottom else max(h * 0.5f, t + 40 * d)
    // the whole sphere stays in view
    val r = min(w * 0.45f, (b - t) * 0.5f)
    val g0 = Globe(lat, lon, r, w / 2, 0f)
    val yYou = g0.screen(g0.vec(you[0], you[1])).y
    val ySel = if (sel != null) g0.screen(g0.vec(sel[0], sel[1])).y else yYou
    val minTop = min(yYou - 14 * d, if (sel != null) ySel - pinH else yYou - 14 * d)
    val maxBottom = max(yYou, ySel) + 16 * d
    // centre the sphere in the band, then move it down if the flag pin would reach the header
    var cy = (t + b) / 2
    if (cy + minTop < t) cy = t - minTop
    return Globe(lat, lon, r, w / 2, cy)
}

/**
 * A dotted globe that turns to face the route from "you" to the selected server.
 *
 * @param selected country code of the selected config (gets the flag pin and the arc), or null
 * @param state disconnected | connecting | connected | disconnecting
 * @param others country codes of the other configs, shown as quiet dots
 * @param topSafe / bottomSafe window y (px) of the band that is free of other content; read while drawing
 * @param pinScale size of the flag pin (smaller on short screens)
 * @param card what to show for a country the user tapped (one dot per country); it is placed next to that dot
 *
 * The globe can be turned by dragging. It stays where the user left it for a while, then turns back to the route.
 */
@Composable
fun WorldMap(modifier: Modifier, selected: String?, state: String, others: Set<String>, animate: Boolean, topSafe: () -> Float, bottomSafe: () -> Float, pinScale: Float = 1f,
    card: (@Composable (code: String, close: () -> Unit) -> Unit)? = null) {
    val ctx = LocalContext.current
    val c = pal
    val dots = remember { MapData.dots(ctx) }
    val you = remember { floatArrayOf(35.7f, 51.4f) }
    val sel = remember(selected) { Geo.position(selected)?.let { floatArrayOf(it[0].toFloat(), it[1].toFloat()) } }
    val flag = remember(selected) { Flags.get(ctx, selected) }
    val pinCodes = remember(others, selected) { others.filter { it != selected && Geo.position(it) != null }.sorted() }
    val pins = remember(pinCodes) { pinCodes.map { Geo.position(it)!! }.map { floatArrayOf(it[0].toFloat(), it[1].toFloat()) } }

    // the globe turns so that the middle of the route faces the viewer, seen slightly from above
    val b = sel ?: you
    var dLon = b[1] - you[1]
    if (dLon > 180) dLon -= 360
    if (dLon < -180) dLon += 360
    val spec = tween<Float>(if (animate) 900 else 0)
    // these are read only inside the draw blocks, so animation frames redraw without recomposing
    val targetLon = you[1] + dLon / 2
    val targetLat = ((you[0] + b[0]) / 2 + 10f).coerceIn(-60f, 62f)
    val vLon = remember { Animatable(targetLon) }
    val vLat = remember { Animatable(targetLat) }
    val scope = rememberCoroutineScope()
    val dens = androidx.compose.ui.platform.LocalDensity.current.density
    var picked by remember { mutableStateOf<String?>(null) }
    // when the user last moved the globe by hand (0 = it follows the route)
    var touched by remember { mutableLongStateOf(0L) }
    /** the same place on the sphere, written as the longitude nearest to where the globe is now (no long way round) */
    fun near(lon: Float): Float { var x = lon; val cur = vLon.value; while (x - cur > 180f) x -= 360f; while (x - cur < -180f) x += 360f; return x }
    suspend fun turnTo(lon: Float, lat: Float) { kotlinx.coroutines.coroutineScope { launch { vLon.animateTo(near(lon), spec) }; vLat.animateTo(lat, spec) } }
    // a new route brings the globe back to it
    LaunchedEffect(targetLon, targetLat) { picked = null; touched = 0L; turnTo(targetLon, targetLat) }
    // left alone for a while (and no card open): turn back to the route
    LaunchedEffect(touched, picked) { if (touched != 0L && picked == null) { delay(12000); touched = 0L; turnTo(targetLon, targetLat) } }
    LaunchedEffect(Unit) { androidx.compose.runtime.snapshotFlow { vLon.value to picked }.collect { Ui.mapLon = it.first; Ui.mapPicked = it.second } }
    val selNow = rememberUpdatedState(sel)
    val selCode = rememberUpdatedState(selected)
    val pinsNow = rememberUpdatedState(pins)
    val codesNow = rememberUpdatedState(pinCodes)
    val canPick = rememberUpdatedState(card != null)
    val still = remember { mutableFloatStateOf(0.35f) }
    val clock: State<Float> = if (animate) rememberInfiniteTransition(label = "map").animateFloat(0f, 1f, infiniteRepeatable(tween(2400, easing = LinearEasing), RepeatMode.Restart), label = "t") else still

    Box(modifier.pointerInput(Unit) {
        detectDragGestures(onDragStart = { touched = System.nanoTime() }) { change, drag ->
            change.consume()
            val g = globe(size.width.toFloat(), size.height.toFloat(), density, vLon.value, vLat.value, you, selNow.value, topSafe(), bottomSafe(), 92 * pinScale * density)
            // the surface follows the finger
            val k = 57.2958f / g.r
            val lon = vLon.value - drag.x * k
            val lat = (vLat.value + drag.y * k).coerceIn(-70f, 70f)
            scope.launch { vLon.snapTo(lon); vLat.snapTo(lat) }
            touched = System.nanoTime()
        }
    }.pointerInput(Unit) {
        detectTapGestures { pos ->
            if (!canPick.value) return@detectTapGestures
            val d = density
            val g = globe(size.width.toFloat(), size.height.toFloat(), d, vLon.value, vLat.value, you, selNow.value, topSafe(), bottomSafe(), 92 * pinScale * d)
            var best: String? = null
            var bestD = 24 * d
            for ((i, p) in pinsNow.value.withIndex()) {
                val v = g.vec(p[0], p[1])
                if (v[2] <= 0.05f) continue
                val dist = (g.screen(v) - pos).getDistance()
                if (dist < bestD) { bestD = dist; best = codesNow.value[i] }
            }
            // the chosen country: its dot on the ground or the flag above it
            val s0 = selNow.value
            if (s0 != null && selCode.value != null) {
                val v = g.vec(s0[0], s0[1])
                if (v[2] > 0.05f) {
                    val pt = g.screen(v)
                    val head = Offset(pt.x, pt.y - (46 + 17) * d * pinScale)
                    val dist = min((pt - pos).getDistance(), (head - pos).getDistance() - 8 * d)
                    if (dist < bestD) { bestD = dist; best = selCode.value }
                }
            }
            picked = best
            if (best != null) {
                touched = System.nanoTime()
                Geo.position(best)?.let { ll -> scope.launch { turnTo(ll[1].toFloat(), (ll[0].toFloat() + 10f).coerceIn(-60f, 62f)) } }
            }
        }
    }.onSizeChanged { box ->
        Ui.mapLocate = { code ->
            Geo.position(code)?.let { ll ->
                val g = globe(box.width.toFloat(), box.height.toFloat(), dens, vLon.value, vLat.value, you, selNow.value, topSafe(), bottomSafe(), 92 * pinScale * dens)
                val v = g.vec(ll[0].toFloat(), ll[1].toFloat())
                if (v[2] > 0.05f) g.screen(v) else null
            }
        }
    }) {
        // the sphere and its land dots: redrawn only while the globe turns
        Canvas(Modifier.fillMaxSize()) {
            val d = density
            val w = size.width
            val h = size.height
            val g = globe(w, h, d, vLon.value, vLat.value, you, sel, topSafe(), bottomSafe(), 92 * pinScale * d)
            val centre = Offset(g.cx, g.cy)
            drawRect(Brush.radialGradient(listOf(c.glowA, Color.Transparent), center = Offset(w * 0.85f, -h * 0.05f), radius = w * 1.1f))
            // atmosphere, then the body of the sphere lit from the upper left
            drawCircle(Brush.radialGradient(0.80f to Color.Transparent, 0.86f to c.primary.copy(alpha = if (c.dark) 0.20f else 0.14f), 1f to Color.Transparent, center = centre, radius = g.r * 1.16f), g.r * 1.16f, centre)
            val body = if (c.dark) listOf(Color(0xFF1B2247), Color(0xFF111631), Color(0xFF0A0E1C)) else listOf(Color(0xFFFFFFFF), Color(0xFFE9EDFB), Color(0xFFD5DCF6))
            drawCircle(Brush.radialGradient(body, center = Offset(g.cx - g.r * 0.35f, g.cy - g.r * 0.45f), radius = g.r * 1.5f), g.r, centre)
            drawCircle(c.primary.copy(alpha = if (c.dark) 0.35f else 0.25f), g.r, centre, style = Stroke(1.2f * d))

            val groups = Array(6) { ArrayList<Offset>(700) }
            for (i in dots.lat.indices) {
                val v = g.vec(dots.lat[i], dots.lon[i])
                if (v[2] <= 0.04f) continue
                val p = g.screen(v)
                if (p.x < -4 || p.x > w + 4 || p.y < -4 || p.y > h + 4) continue
                // dots near the edge of the sphere are dimmer: that is what makes it read as round
                val depth = if (v[2] < 0.35f) 0 else if (v[2] < 0.7f) 1 else 2
                groups[(if (dots.group[i].toInt() == 3) 3 else 0) + depth].add(p)
            }
            val dot = min(2.0f, max(1.1f, g.r / d / 190f)) * 2 * d
            val base = if (c.dark) Color(0xFF8E9BFF) else Color(0xFF4F5EE8)
            val lit = if (c.dark) Color(0xFFFFC56B) else Color(0xFFF58A1F)
            val alphas = if (c.dark) floatArrayOf(0.14f, 0.28f, 0.42f) else floatArrayOf(0.16f, 0.30f, 0.46f)
            for (k in 0..2) {
                drawPoints(groups[k], PointMode.Points, base.copy(alpha = alphas[k]), strokeWidth = dot * (0.8f + 0.1f * k), cap = StrokeCap.Round)
                drawPoints(groups[3 + k], PointMode.Points, lit.copy(alpha = alphas[k] * 1.7f), strokeWidth = dot * (0.8f + 0.1f * k), cap = StrokeCap.Round)
            }
        }
        // markers and the animated arc
        Canvas(Modifier.fillMaxSize()) {
            val d = density
            val w = size.width
            val h = size.height
            val g = globe(w, h, d, vLon.value, vLat.value, you, sel, topSafe(), bottomSafe(), 92 * pinScale * d)
            val t = clock.value
            val on = state == "connected"
            val busy = state == "connecting" || state == "disconnecting"
            val blue = if (c.dark) Color(0xFF8FA0FF) else Color(0xFF4F5EE8)
            val accent = if (on) c.green else if (busy) c.amber else blue
            val youV = g.vec(you[0], you[1])
            val youPt = g.screen(youV)

            for (p in pins) {
                val v = g.vec(p[0], p[1])
                if (v[2] <= 0.05f) continue
                val pt = g.screen(v)
                drawCircle(c.green.copy(alpha = 0.16f), 6 * d, pt)
                drawCircle(c.green.copy(alpha = 0.85f), 2.6f * d, pt)
            }

            if (sel != null) {
                val selV = g.vec(sel[0], sel[1])
                arc(g, youV, selV, on, busy, t, blue, c.green, c.amber, c.dark, d)
                if (selV[2] > -0.2f) pin(g.screen(selV), accent, t, flag, c.dark, d * pinScale)
            }

            // "you": white dot with a soft pulse
            val pulse = (t * 2f) % 1f
            drawOval(blue.copy(alpha = (1 - pulse) * 0.7f), topLeft = Offset(youPt.x - (6 + pulse * 18) * d, youPt.y - (6 + pulse * 18) * 0.6f * d), size = Size((6 + pulse * 18) * 2 * d, (6 + pulse * 18) * 1.2f * d), style = Stroke(1.5f * d))
            drawCircle(Color.White, 6.5f * d, youPt)
            drawCircle(blue, 4.2f * d, youPt)
        }
        // the card of the country the user tapped, kept next to its dot while the globe moves
        val code = picked
        val where = remember(code) { Geo.position(code)?.let { floatArrayOf(it[0].toFloat(), it[1].toFloat()) } }
        if (code != null && where != null && card != null) {
            Box(Modifier.layout { m, cons ->
                val p = m.measure(cons.copy(minWidth = 0, minHeight = 0))
                layout(cons.maxWidth, cons.maxHeight) {
                    val d = density
                    val w = cons.maxWidth.toFloat()
                    val g = globe(w, cons.maxHeight.toFloat(), d, vLon.value, vLat.value, you, selNow.value, topSafe(), bottomSafe(), 92 * pinScale * d)
                    val pt = g.screen(g.vec(where[0], where[1]))
                    val x = (pt.x - p.width / 2f).coerceIn(8 * d, max(8 * d, w - p.width - 8 * d))
                    // above the dot; below it for the chosen country (its flag stands above) or when there is no room
                    val top = topSafe()
                    var y = pt.y - p.height - 14 * d
                    if (code == selCode.value || y < top) y = pt.y + 14 * d
                    p.place(x.roundToInt(), y.roundToInt())
                }
            }) { card(code) { picked = null } }
        }
    }
}

/** The route as a great-circle arc lifted off the surface, so it reads as a flight path over the globe. */
private fun DrawScope.arc(g: Globe, a: FloatArray, b: FloatArray, on: Boolean, busy: Boolean, t: Float, blue: Color, green: Color, amber: Color, dark: Boolean, d: Float) {
    val dot = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]).coerceIn(-1f, 1f)
    val angle = acos(dot)
    if (angle < 0.01f) return
    val height = min(0.34f, 0.10f + angle * 0.16f)
    val sinA = sin(angle)
    fun at(u: Float): Offset {
        val ka = sin((1 - u) * angle) / sinA
        val kb = sin(u * angle) / sinA
        val v = floatArrayOf(a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb)
        return g.screen(v, 1f + height * sin(PI.toFloat() * u))
    }
    val steps = 36
    val path = Path()
    for (i in 0..steps) {
        val p = at(i / steps.toFloat())
        if (i == 0) path.moveTo(p.x, p.y) else path.lineTo(p.x, p.y)
    }
    val start = at(0f)
    val end = at(1f)
    if (on) {
        drawPath(path, green.copy(alpha = 0.16f), style = Stroke(9 * d, cap = StrokeCap.Round))
        drawPath(path, Brush.linearGradient(listOf(blue, green), start, end), style = Stroke(2.4f * d, cap = StrokeCap.Round))
        for (i in 0 until 2) {
            val p = at((t * 1.1f + i * 0.5f) % 1f)
            drawCircle(green.copy(alpha = 0.35f), 6 * d, p)
            drawCircle(Color.White, 2.6f * d, p)
        }
    } else {
        val phase = if (busy) -t * 96 * d else 0f
        val color = if (busy) amber else blue.copy(alpha = if (dark) 0.55f else 0.5f)
        drawPath(path, color, style = Stroke((if (busy) 2.2f else 1.6f) * d, cap = StrokeCap.Round, pathEffect = PathEffect.dashPathEffect(floatArrayOf(5 * d, 7 * d), phase)))
    }
}

private fun DrawScope.pin(pt: Offset, col: Color, t: Float, flag: androidx.compose.ui.graphics.ImageBitmap?, dark: Boolean, d: Float) {
    val r = 17 * d
    val stem = 46 * d
    // ground rings
    val rp = (t * 1.5f) % 1f
    drawOval(col.copy(alpha = 0.55f), topLeft = Offset(pt.x - 7 * d, pt.y - 4 * d), size = Size(14 * d, 8 * d), style = Stroke(1.2f * d))
    drawOval(col.copy(alpha = (1 - rp) * 0.6f), topLeft = Offset(pt.x - (8 + rp * 22) * d, pt.y - (5 + rp * 13) * d), size = Size((8 + rp * 22) * 2 * d, (5 + rp * 13) * 2 * d), style = Stroke(1.2f * d))
    drawCircle(col, 2.4f * d, pt)
    drawLine(Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.9f), col), startY = pt.y - stem, endY = pt.y), Offset(pt.x, pt.y), Offset(pt.x, pt.y - stem), strokeWidth = 2 * d)
    val c = Offset(pt.x, pt.y - stem - r + 2 * d)
    drawCircle(col.copy(alpha = 0.25f), r + 8 * d, c)
    drawCircle(col, r + 3.5f * d, c)
    drawCircle(if (dark) Color(0xFF0F1426) else Color.White, r + 1.5f * d, c)
    val clip = Path().apply { addOval(Rect(c.x - r, c.y - r, c.x + r, c.y + r)) }
    clipPath(clip) {
        if (flag != null) drawImage(flag, dstOffset = IntOffset((c.x - r).roundToInt(), (c.y - r).roundToInt()), dstSize = IntSize((r * 2).roundToInt(), (r * 2).roundToInt()))
        else drawCircle(Color(0xFF5B6BD6), r, c)
    }
}
