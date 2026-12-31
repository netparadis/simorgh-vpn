package com.simorgh.vpn.core

/**
 * Sharing the tunnel with other devices on the same network (TV, console, another phone):
 * a second local proxy door that listens on every interface, optionally behind a user name and password.
 * Mirrors src/main/share.js.
 */
object Share {
    /** The part of the settings the config builders need: null when sharing is off. */
    fun option(s: JObj, port: Int = 0): JObj? {
        if (!s.b("share")) return null
        val o = jobj("port" to (if (port > 0) port else s.i("sharePort").let { if (it > 0) it else 10810 }))
        if (s.b("shareAuth") && s.s("sharePass").isNotEmpty()) { o["user"] = s.s("shareUser").ifEmpty { "paradis" }; o["pass"] = s.s("sharePass") }
        return o
    }

    /** A link other proxy apps (and Paradis itself) can import by scanning. */
    fun link(host: String, port: Int, user: String, pass: String, name: String = "Paradis"): String {
        val auth = if (user.isNotEmpty()) java.util.Base64.getEncoder().withoutPadding().encodeToString("$user:$pass".toByteArray()) + "@" else ""
        return "socks://$auth$host:$port#" + java.net.URLEncoder.encode(name, "UTF-8").replace("+", "%20")
    }

    /** A password that is easy to type on a TV remote: lower-case letters and digits without look-alikes. */
    fun newPassword(n: Int = 8): String {
        val abc = "abcdefghjkmnpqrstuvwxyz23456789"
        val r = java.security.SecureRandom()
        return (1..n).map { abc[r.nextInt(abc.length)] }.joinToString("")
    }

    /** Addresses other devices can reach this one at, the most likely first. Input: (interface name, IPv4 address). */
    fun rank(addrs: List<Pair<String, String>>): List<String> {
        val keep = addrs.filter { (name, ip) ->
            !ip.startsWith("127.") && !ip.startsWith("169.254.") && ip != "172.19.0.1" &&
                !Regex("^(tun|rmnet|ccmni|pdp|dummy|lo|v4-rmnet|clat)", RegexOption.IGNORE_CASE).containsMatchIn(name)
        }.map { it.second }.distinct()
        fun score(ip: String) = when {
            ip.startsWith("192.168.") -> 0
            ip.startsWith("10.") -> 1
            Regex("^172\\.(1[6-9]|2\\d|3[01])\\.").containsMatchIn(ip) -> 2
            else -> 3
        }
        return keep.sortedBy { score(it) }
    }
}
