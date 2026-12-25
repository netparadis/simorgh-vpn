package com.simorgh.vpn.ui

import android.content.Context
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import com.simorgh.vpn.core.Geo
import com.simorgh.vpn.core.Json
import com.simorgh.vpn.core.a
import com.simorgh.vpn.core.d
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** The dotted world map: land dots (lat/lon) in four brightness groups, the last one being "city lights". */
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
                while (i + 1 < runs.size) {
                    for (j in 0 until runs[i + 1]) {
                        val ix = runs[i] + j
                        val lo = -180 + ix * step
                        var lit = 0.0
                        for (c in CITIES) { val d = abs(c.first - la) + abs(c.second - lo) * 0.8; if (d < 3.2) lit = max(lit, 1 - d / 3.2) }
                        val h = hash(ix, r)
                        lat.add(la.toFloat()); lon.add(lo.toFloat())
                        val g = if (lit > 0 && h < 0.35 + lit * 0.6) 3 else if (h < 0.34f) 0 else if (h < 0.67f) 1 else 2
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

private class View(val lon: Float, val lat: Float, val k: Float)

/** Flat map with a light perspective tilt: rows nearer the bottom are drawn larger. Units are dp; [d] converts to px. */
private fun project(lat: Float, lon: Float, v: View, w: Float, cy: Float, d: Float): Offset {
    var dl = lon - v.lon
    if (dl > 180) dl -= 360
    if (dl < -180) dl += 360
    val x = dl * v.k
    val y = (v.lat - lat) * v.k * 1.28f
    val s = 1f / max(0.35f, 1f - y * 0.0011f)
    return Offset(w / 2 + x * s * d, cy + y * s * 0.7f * d)
}

private class Camera(val view: View, val cy: Float)

/**
 * Chooses zoom and vertical position so that "you", the selected server and its flag pin sit inside
 * the free band of the screen (between the header and the connect button), whatever the screen size.
 */
private fun camera(w: Float, h: Float, d: Float, lon: Float, lat: Float, span: Float, you: FloatArray, sel: FloatArray?, top: Float, bottom: Float, pinH: Float): Camera {
    val t = if (top > 0f) top else h * 0.16f
    val b = if (bottom > t + 40 * d) bottom else max(h * 0.5f, t + 40 * d)
    var k = min(9.5f, max(2.6f, (w / d * 0.56f) / span))
    var v = View(lon, lat, k)
    var yYou = project(you[0], you[1], v, w, 0f, d).y
    var ySel = if (sel != null) project(sel[0], sel[1], v, w, 0f, d).y else yYou
    val room = (b - t) - pinH - 30 * d
    val spread = abs(ySel - yYou)
    if (sel != null && spread > room && room > 20 * d) {
        // short screen: zoom out until both ends fit
        k = max(2.2f, k * room / spread)
        v = View(lon, lat, k)
        yYou = project(you[0], you[1], v, w, 0f, d).y
        ySel = project(sel[0], sel[1], v, w, 0f, d).y
    }
    val minTop = min(yYou - 14 * d, if (sel != null) ySel - pinH else yYou - 14 * d)
    val maxBottom = max(yYou, ySel) + 16 * d
    var cy = (t + b) / 2 - (minTop + maxBottom) / 2
    if (cy + minTop < t) cy = t - minTop
    return Camera(v, cy)
}

/**
 * @param selected country code of the selected config (gets the flag pin and the arc), or null
 * @param state disconnected | connecting | connected | disconnecting
 * @param others country codes of the other configs, shown as quiet dots
 * @param topSafe / bottomSafe window y (px) of the band that is free of other content; read while drawing
 * @param pinScale size of the flag pin (smaller on short screens)
 */
@Composable
fun WorldMap(modifier: Modifier, selected: String?, state: String, others: Set<String>, animate: Boolean, topSafe: () -> Float, bottomSafe: () -> Float, pinScale: Float = 1f) {
    val ctx = LocalContext.current
    val c = pal
    val dots = remember { MapData.dots(ctx) }
    val you = remember { floatArrayOf(35.7f, 51.4f) }
    val sel = remember(selected) { Geo.position(selected)?.let { floatArrayOf(it[0].toFloat(), it[1].toFloat()) } }
    val flag = remember(selected) { Flags.get(ctx, selected) }
    val pins = remember(others, selected) { others.filter { it != selected }.mapNotNull { Geo.position(it) }.map { floatArrayOf(it[0].toFloat(), it[1].toFloat()) } }

    // camera: frame "you" and the selected server
    val b = sel ?: you
    var dLon = b[1] - you[1]
    if (dLon > 180) dLon -= 360
    if (dLon < -180) dLon += 360
    val span = max(max(abs(dLon), abs(b[0] - you[0]) * 1.9f), 26f)
    val spec = tween<Float>(if (animate) 800 else 0)
    // these are read only inside the draw blocks, so animation frames redraw without recomposing
    val vLon = animateFloatAsState(you[1] + dLon / 2, spec, label = "lon")
    val vLat = animateFloatAsState((you[0] + b[0]) / 2 + 3f, spec, label = "lat")
    val vSpan = animateFloatAsState(span, spec, label = "span")
    val still = remember { mutableFloatStateOf(0.35f) }
    val clock: State<Float> = if (animate) rememberInfiniteTransition(label = "map").animateFloat(0f, 1f, infiniteRepeatable(tween(2400, easing = LinearEasing), RepeatMode.Restart), label = "t") else still

    Box(modifier) {
        // land dots: redrawn only while the camera moves
        Canvas(Modifier.fillMaxSize()) {
            val d = density
            val w = size.width
            val h = size.height
            val cam = camera(w, h, d, vLon.value, vLat.value, vSpan.value, you, sel, topSafe(), bottomSafe(), 92 * pinScale * d)
            val v = cam.view
            val k = v.k
            val cy = cam.cy
            drawRect(Brush.radialGradient(listOf(c.glowA, Color.Transparent), center = Offset(w * 0.85f, -h * 0.05f), radius = w * 1.1f))
            drawRect(Brush.radialGradient(listOf(c.glowB, Color.Transparent), center = Offset(0f, 0f), radius = w * 0.9f))
            val groups = Array(4) { ArrayList<Offset>(1200) }
            val lonSpan = (w / d / k) * 0.9f + 12f
            for (i in dots.lat.indices) {
                var dl = dots.lon[i] - v.lon
                if (dl > 180) dl -= 360
                if (dl < -180) dl += 360
                if (abs(dl) > lonSpan) continue
                val p = project(dots.lat[i], dots.lon[i], v, w, cy, d)
                if (p.x < -6 || p.x > w + 6 || p.y < -6 || p.y > h + 6) continue
                groups[dots.group[i].toInt()].add(p)
            }
            val r = min(3.2f, max(0.9f, k * 0.3f)) * d
            val base = if (c.dark) Color(0xFF7C8BFF) else Color(0xFF4F5EE8)
            val lit = if (c.dark) Color(0xFFFFBE5A) else Color(0xFFF58A1F)
            val top = if (c.dark) 0.9f else 0.7f
            drawPoints(groups[0], PointMode.Points, base.copy(alpha = top * 0.55f), strokeWidth = r * 2, cap = StrokeCap.Round)
            drawPoints(groups[1], PointMode.Points, base.copy(alpha = top * 0.75f), strokeWidth = r * 2, cap = StrokeCap.Round)
            drawPoints(groups[2], PointMode.Points, base.copy(alpha = top * 0.95f), strokeWidth = r * 2, cap = StrokeCap.Round)
            drawPoints(groups[3], PointMode.Points, lit.copy(alpha = 0.85f), strokeWidth = r * 2, cap = StrokeCap.Round)
        }
        // markers and the animated arc
        Canvas(Modifier.fillMaxSize()) {
            val d = density
            val w = size.width
            val h = size.height
            val cam = camera(w, h, d, vLon.value, vLat.value, vSpan.value, you, sel, topSafe(), bottomSafe(), 92 * pinScale * d)
            val v = cam.view
            val cy = cam.cy
            val t = clock.value
            val on = state == "connected"
            val busy = state == "connecting" || state == "disconnecting"
            val blue = if (c.dark) Color(0xFF8FA0FF) else Color(0xFF4F5EE8)
            val accent = if (on) c.green else if (busy) c.amber else blue
            val youPt = project(you[0], you[1], v, w, cy, d)

            for (p in pins) {
                val pt = project(p[0], p[1], v, w, cy, d)
                if (pt.x < -10 || pt.x > w + 10 || pt.y < -10 || pt.y > h + 10) continue
                drawCircle(c.green.copy(alpha = 0.18f), 7 * d, pt)
                drawCircle(c.green.copy(alpha = 0.9f), 3 * d, pt)
            }

            if (sel != null) {
                val sp = project(sel[0], sel[1], v, w, cy, d)
                arc(youPt, sp, on, busy, t, blue, c.green, c.amber, c.dark, d)
                pin(sp, accent, t, flag, c.dark, d * pinScale)
            }

            // "you": white dot with a soft pulse
            val pulse = (t * 2f) % 1f
            drawOval(blue.copy(alpha = (1 - pulse) * 0.7f), topLeft = Offset(youPt.x - (6 + pulse * 18) * d, youPt.y - (6 + pulse * 18) * 0.6f * d), size = Size((6 + pulse * 18) * 2 * d, (6 + pulse * 18) * 1.2f * d), style = Stroke(1.5f * d))
            drawCircle(Color.White, 6.5f * d, youPt)
            drawCircle(blue, 4.2f * d, youPt)
        }
    }
}

private fun DrawScope.arc(a: Offset, b: Offset, on: Boolean, busy: Boolean, t: Float, blue: Color, green: Color, amber: Color, dark: Boolean, d: Float) {
    val dist = hypot(b.x - a.x, b.y - a.y)
    if (dist < 4 * d) return
    val m = Offset((a.x + b.x) / 2, (a.y + b.y) / 2 - min(90 * d, dist * 0.42f))
    // quadratic curve a -> m -> b, written as a cubic
    val path = Path().apply {
        moveTo(a.x, a.y)
        cubicTo(a.x + (m.x - a.x) * 2 / 3, a.y + (m.y - a.y) * 2 / 3, b.x + (m.x - b.x) * 2 / 3, b.y + (m.y - b.y) * 2 / 3, b.x, b.y)
    }
    if (on) {
        val brush = Brush.linearGradient(listOf(blue, green), a, b)
        drawPath(path, green.copy(alpha = 0.18f), style = Stroke(9 * d, cap = StrokeCap.Round))
        drawPath(path, brush, style = Stroke(2.4f * d, cap = StrokeCap.Round))
        for (i in 0 until 2) {
            val u = (t * 1.1f + i * 0.5f) % 1f
            val q = 1 - u
            val p = Offset(q * q * a.x + 2 * q * u * m.x + u * u * b.x, q * q * a.y + 2 * q * u * m.y + u * u * b.y)
            drawCircle(green.copy(alpha = 0.35f), 6 * d, p)
            drawCircle(Color.White, 2.6f * d, p)
        }
    } else {
        val phase = if (busy) -t * 96 * d else 0f
        val color = if (busy) amber else blue.copy(alpha = if (dark) 0.5f else 0.45f)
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
