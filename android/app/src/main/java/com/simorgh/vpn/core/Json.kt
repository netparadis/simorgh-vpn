package com.simorgh.vpn.core

/**
 * A very small JSON model used by the config logic: objects are ordered maps, arrays are
 * lists, numbers are Long or Double. It has no Android dependencies, so the same code is
 * exercised by plain JVM tests against fixtures produced by the desktop (JavaScript) build.
 */
typealias JObj = LinkedHashMap<String, Any?>
typealias JArr = ArrayList<Any?>

fun jobj(vararg pairs: Pair<String, Any?>): JObj {
    val m = JObj()
    for ((k, v) in pairs) m[k] = v
    return m
}

fun jarr(vararg items: Any?): JArr = JArr(items.toList())

/** JavaScript-like truthiness. */
fun truthy(v: Any?): Boolean = when (v) {
    null -> false
    is Boolean -> v
    is Number -> v.toDouble() != 0.0
    is String -> v.isNotEmpty()
    else -> true
}

fun JObj.s(key: String, def: String = ""): String = when (val v = this[key]) {
    null -> def
    is String -> v
    is Double -> if (v == Math.floor(v) && !v.isInfinite()) v.toLong().toString() else v.toString()
    else -> v.toString()
}

fun JObj.i(key: String, def: Int = 0): Int = when (val v = this[key]) {
    is Number -> v.toInt()
    is String -> parseIntJs(v) ?: def
    else -> def
}

fun JObj.l(key: String, def: Long = 0): Long = when (val v = this[key]) {
    is Number -> v.toLong()
    is String -> v.trim().toLongOrNull() ?: def
    else -> def
}

fun JObj.d(key: String, def: Double = 0.0): Double = when (val v = this[key]) {
    is Number -> v.toDouble()
    is String -> v.trim().toDoubleOrNull() ?: def
    else -> def
}

fun JObj.b(key: String): Boolean = truthy(this[key])

@Suppress("UNCHECKED_CAST")
fun JObj.o(key: String): JObj? = this[key] as? JObj

@Suppress("UNCHECKED_CAST")
fun JObj.a(key: String): JArr? = this[key] as? JArr

fun JObj.strings(key: String): List<String> = (a(key) ?: emptyList<Any?>()).filterNotNull().map { it.toString() }

/** Like JavaScript's parseInt(s, 10): leading digits only, null when there are none. */
fun parseIntJs(s: String?): Int? {
    if (s == null) return null
    val m = Regex("^\\s*([+-]?\\d+)").find(s) ?: return null
    return m.groupValues[1].toLongOrNull()?.coerceIn(Int.MIN_VALUE.toLong(), Int.MAX_VALUE.toLong())?.toInt()
}

fun deepCopy(v: Any?): Any? = when (v) {
    is Map<*, *> -> JObj().also { m -> for ((k, x) in v) m[k.toString()] = deepCopy(x) }
    is List<*> -> JArr().also { l -> for (x in v) l.add(deepCopy(x)) }
    else -> v
}

/** Removes null, empty-string and empty-array members (recursively through objects). */
fun clean(o: JObj): JObj {
    val it = o.entries.iterator()
    while (it.hasNext()) {
        val v = it.next().value
        when {
            v == null -> it.remove()
            v is String && v.isEmpty() -> it.remove()
            v is List<*> -> if (v.isEmpty()) it.remove()
            v is Map<*, *> -> @Suppress("UNCHECKED_CAST") clean(v as JObj)
        }
    }
    return o
}

class JsonException(msg: String) : Exception(msg)

object Json {
    fun parse(text: String): Any? {
        val p = Parser(text)
        p.ws()
        val v = p.value()
        p.ws()
        if (p.i < text.length) throw JsonException("unexpected character at ${p.i}")
        return v
    }

    fun parseObj(text: String): JObj = parse(text) as? JObj ?: throw JsonException("not an object")

    fun str(v: Any?, pretty: Boolean = false): String {
        val sb = StringBuilder()
        write(sb, v, pretty, 0)
        return sb.toString()
    }

    private fun write(sb: StringBuilder, v: Any?, pretty: Boolean, depth: Int) {
        when (v) {
            null -> sb.append("null")
            is String -> quote(sb, v)
            is Boolean -> sb.append(v.toString())
            is Int, is Long, is Short, is Byte -> sb.append(v.toString())
            is Number -> {
                val d = v.toDouble()
                if (d.isNaN() || d.isInfinite()) sb.append("null")
                else if (d == Math.floor(d) && Math.abs(d) < 9.0e15) sb.append(d.toLong().toString())
                else sb.append(d.toString())
            }
            is Map<*, *> -> {
                if (v.isEmpty()) { sb.append("{}"); return }
                sb.append('{')
                var first = true
                for ((k, x) in v) {
                    if (!first) sb.append(',')
                    first = false
                    if (pretty) nl(sb, depth + 1)
                    quote(sb, k.toString())
                    sb.append(if (pretty) ": " else ":")
                    write(sb, x, pretty, depth + 1)
                }
                if (pretty) nl(sb, depth)
                sb.append('}')
            }
            is Iterable<*> -> {
                val list = v.toList()
                if (list.isEmpty()) { sb.append("[]"); return }
                sb.append('[')
                var first = true
                for (x in list) {
                    if (!first) sb.append(',')
                    first = false
                    if (pretty) nl(sb, depth + 1)
                    write(sb, x, pretty, depth + 1)
                }
                if (pretty) nl(sb, depth)
                sb.append(']')
            }
            else -> quote(sb, v.toString())
        }
    }

    private fun nl(sb: StringBuilder, depth: Int) {
        sb.append('\n')
        for (i in 0 until depth) sb.append("  ")
    }

    private fun quote(sb: StringBuilder, s: String) {
        sb.append('"')
        for (c in s) {
            when (c) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                '\b' -> sb.append("\\b")
                '\u000C' -> sb.append("\\f")
                else -> if (c < ' ' || c == '\u2028' || c == '\u2029') sb.append(String.format("\\u%04x", c.code)) else sb.append(c)
            }
        }
        sb.append('"')
    }

    private class Parser(val t: String) {
        var i = 0

        fun ws() {
            while (i < t.length && (t[i] == ' ' || t[i] == '\n' || t[i] == '\r' || t[i] == '\t' || t[i] == '\uFEFF')) i++
        }

        fun value(): Any? {
            if (i >= t.length) throw JsonException("unexpected end")
            return when (val c = t[i]) {
                '{' -> obj()
                '[' -> arr()
                '"' -> string()
                't' -> lit("true", true)
                'f' -> lit("false", false)
                'n' -> lit("null", null)
                else -> if (c == '-' || c in '0'..'9') number() else throw JsonException("unexpected character '$c' at $i")
            }
        }

        private fun lit(word: String, v: Any?): Any? {
            if (!t.startsWith(word, i)) throw JsonException("unexpected token at $i")
            i += word.length
            return v
        }

        private fun number(): Any {
            val st = i
            if (t[i] == '-') i++
            while (i < t.length && t[i] in '0'..'9') i++
            var frac = false
            if (i < t.length && t[i] == '.') { frac = true; i++; while (i < t.length && t[i] in '0'..'9') i++ }
            if (i < t.length && (t[i] == 'e' || t[i] == 'E')) {
                frac = true; i++
                if (i < t.length && (t[i] == '+' || t[i] == '-')) i++
                while (i < t.length && t[i] in '0'..'9') i++
            }
            val s = t.substring(st, i)
            if (!frac) s.toLongOrNull()?.let { return it }
            return s.toDoubleOrNull() ?: throw JsonException("bad number at $st")
        }

        private fun string(): String {
            i++
            val sb = StringBuilder()
            while (true) {
                if (i >= t.length) throw JsonException("unterminated string")
                val c = t[i++]
                if (c == '"') break
                if (c != '\\') { sb.append(c); continue }
                if (i >= t.length) throw JsonException("unterminated string")
                when (val e = t[i++]) {
                    'n' -> sb.append('\n'); 'r' -> sb.append('\r'); 't' -> sb.append('\t')
                    'b' -> sb.append('\b'); 'f' -> sb.append('\u000C')
                    'u' -> {
                        if (i + 4 > t.length) throw JsonException("bad escape")
                        sb.append(t.substring(i, i + 4).toInt(16).toChar()); i += 4
                    }
                    else -> sb.append(e)
                }
            }
            return sb.toString()
        }

        private fun obj(): JObj {
            i++
            val m = JObj()
            ws()
            if (i < t.length && t[i] == '}') { i++; return m }
            while (true) {
                ws()
                if (i >= t.length || t[i] != '"') throw JsonException("expected property name at $i")
                val k = string()
                ws()
                if (i >= t.length || t[i] != ':') throw JsonException("expected ':' at $i")
                i++
                ws()
                m[k] = value()
                ws()
                if (i >= t.length) throw JsonException("unterminated object")
                if (t[i] == ',') { i++; continue }
                if (t[i] == '}') { i++; return m }
                throw JsonException("expected ',' or '}' at $i")
            }
        }

        private fun arr(): JArr {
            i++
            val l = JArr()
            ws()
            if (i < t.length && t[i] == ']') { i++; return l }
            while (true) {
                ws()
                l.add(value())
                ws()
                if (i >= t.length) throw JsonException("unterminated array")
                if (t[i] == ',') { i++; continue }
                if (t[i] == ']') { i++; return l }
                throw JsonException("expected ',' or ']' at $i")
            }
        }
    }
}

/** Lenient base64 (standard or URL-safe alphabet, padding optional, junk ignored). */
object B64 {
    private const val ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

    fun decodeBytes(input: String): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        var buf = 0
        var bits = 0
        for (ch in input) {
            val c = when (ch) { '-' -> '+'; '_' -> '/'; else -> ch }
            if (c == '=') break
            val v = ABC.indexOf(c)
            if (v < 0) continue
            buf = (buf shl 6) or v
            bits += 6
            if (bits >= 8) { bits -= 8; out.write((buf shr bits) and 0xFF) }
        }
        return out.toByteArray()
    }

    fun decode(input: String): String = String(decodeBytes(input), Charsets.UTF_8)

    fun encode(text: String): String = encodeBytes(text.toByteArray(Charsets.UTF_8))

    fun encodeBytes(b: ByteArray): String {
        val sb = StringBuilder()
        var i = 0
        while (i < b.size) {
            val b0 = b[i].toInt() and 0xFF
            val b1 = if (i + 1 < b.size) b[i + 1].toInt() and 0xFF else -1
            val b2 = if (i + 2 < b.size) b[i + 2].toInt() and 0xFF else -1
            sb.append(ABC[b0 shr 2])
            sb.append(ABC[((b0 and 3) shl 4) or (if (b1 < 0) 0 else b1 shr 4)])
            sb.append(if (b1 < 0) '=' else ABC[((b1 and 15) shl 2) or (if (b2 < 0) 0 else b2 shr 6)])
            sb.append(if (b2 < 0) '=' else ABC[b2 and 63])
            i += 3
        }
        return sb.toString()
    }
}
