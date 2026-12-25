package com.simorgh.vpn

/** In-memory ring buffer with the output of the cores, shown on the Logs page. */
object Logs {
    class Line(val t: Long, val src: String, val text: String)

    /** Bumped on every new line so screens can refresh cheaply. */
    @Volatile var version = 0
        private set

    private val lines = ArrayDeque<Line>()
    private val ansi = Regex("\u001B\\[[0-9;]*m")

    @Synchronized
    fun add(src: String, text: String) {
        val clean = ansi.replace(text, "").trimEnd()
        if (clean.isEmpty()) return
        lines.addLast(Line(System.currentTimeMillis(), src, clean))
        if (src == "app") try { android.util.Log.i("SIMORGH", clean) } catch (_: Throwable) { }
        while (lines.size > 800) lines.removeFirst()
        version++
    }

    @Synchronized
    fun tail(src: String, n: Int): String = lines.filter { it.src == src }.takeLast(n).joinToString("\n") { it.text }

    @Synchronized
    fun clear() {
        lines.clear()
        version++
    }

    @Synchronized
    fun snapshot(max: Int = 600): List<Line> = lines.takeLast(max)

}
