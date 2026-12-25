package com.simorgh.vpn

import org.json.JSONArray
import org.json.JSONObject

/** In-memory ring buffer with the output of the cores, shown on the Logs page. */
object Logs {
    private data class Line(val t: Long, val src: String, val text: String)

    private val lines = ArrayDeque<Line>()
    private val ansi = Regex("\u001B\\[[0-9;]*m")

    @Synchronized
    fun add(src: String, text: String) {
        val clean = ansi.replace(text, "").trimEnd()
        if (clean.isEmpty()) return
        lines.addLast(Line(System.currentTimeMillis(), src, clean))
        while (lines.size > 800) lines.removeFirst()
    }

    @Synchronized
    fun tail(src: String, n: Int): String = lines.filter { it.src == src }.takeLast(n).joinToString("\n") { it.text }

    @Synchronized
    fun clear() = lines.clear()

    @Synchronized
    fun toJson(): String {
        val arr = JSONArray()
        for (l in lines.takeLast(600)) arr.put(JSONObject().put("t", l.t).put("src", l.src).put("text", l.text))
        return arr.toString()
    }
}
