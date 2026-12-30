package com.simorgh.vpn.core

import java.math.BigInteger
import java.security.SecureRandom

/** Keys, account data and endpoint candidates for a free Cloudflare WARP config (port of src/main/warp.js). */
object Warp {
    const val API = "https://api.cloudflareclient.com/v0a2158/reg"
    /** By address, so the endpoint test does not depend on DNS. */
    const val TEST = "http://1.1.1.1/cdn-cgi/trace"
    private val NETS = listOf("162.159.192", "162.159.195", "188.114.96", "188.114.97", "188.114.98", "188.114.99")
    private val PORTS = listOf(2408, 500, 1701, 4500, 854, 880, 890, 903, 934, 942, 946, 955, 968, 987, 988, 1002, 1070, 1180, 2371, 2506, 3476, 4177, 5279, 7103, 7559, 8319, 8854)
    private val rnd = SecureRandom()

    // ---- X25519 (RFC 7748); Android offers it only from version 13 on. Used once per account, so speed does not matter.
    private val P = BigInteger.ONE.shiftLeft(255) - BigInteger.valueOf(19)
    private val A24 = BigInteger.valueOf(121665)

    fun x25519(scalar: ByteArray, point: ByteArray): ByteArray {
        val k = scalar.copyOf()
        k[0] = (k[0].toInt() and 248).toByte(); k[31] = ((k[31].toInt() and 127) or 64).toByte()
        val u = point.copyOf().also { it[31] = (it[31].toInt() and 127).toByte() }
        val x1 = BigInteger(1, u.reversedArray()).mod(P)
        var x2 = BigInteger.ONE; var z2 = BigInteger.ZERO; var x3 = x1; var z3 = BigInteger.ONE
        var swap = 0
        for (t in 254 downTo 0) {
            val bit = (k[t shr 3].toInt() shr (t and 7)) and 1
            if (swap != bit) { var h = x2; x2 = x3; x3 = h; h = z2; z2 = z3; z3 = h }
            swap = bit
            val a = (x2 + z2).mod(P); val aa = (a * a).mod(P)
            val b = (x2 - z2).mod(P); val bb = (b * b).mod(P)
            val e = (aa - bb).mod(P)
            val da = ((x3 - z3) * a).mod(P); val cb = ((x3 + z3) * b).mod(P)
            x3 = (da + cb).let { (it * it).mod(P) }
            z3 = (da - cb).let { (x1 * (it * it).mod(P)).mod(P) }
            x2 = (aa * bb).mod(P)
            z2 = (e * (aa + A24 * e)).mod(P)
        }
        if (swap == 1) { x2 = x3; z2 = z3 }
        val n = (x2 * z2.modPow(P - BigInteger.valueOf(2), P)).mod(P).toByteArray()
        val out = ByteArray(32)
        for (i in 0 until minOf(32, n.size)) out[i] = n[n.size - 1 - i]
        return out
    }

    class Keys(val privateKey: String, val publicKey: String)
    fun newKeys(): Keys {
        val k = ByteArray(32).also { rnd.nextBytes(it) }
        k[0] = (k[0].toInt() and 248).toByte(); k[31] = ((k[31].toInt() and 127) or 64).toByte()
        return Keys(B64.encodeBytes(k), B64.encodeBytes(x25519(k, ByteArray(32).also { it[0] = 9 })))
    }

    fun registerBody(publicKey: String, now: String): String = Json.str(jobj("key" to publicKey, "install_id" to "", "fcm_token" to "", "tos" to now, "type" to "Android", "model" to "PC", "locale" to "en_US", "warp_enabled" to true))
    val HEADERS = mapOf("Content-Type" to "application/json; charset=UTF-8", "User-Agent" to "okhttp/3.12.1", "CF-Client-Version" to "a-6.30-3596")

    /** Cloudflare's answer -> what the config needs. */
    fun accountFrom(j: JObj, privateKey: String): JObj {
        val c = j.o("config") ?: j.o("result")?.o("config")
        @Suppress("UNCHECKED_CAST") val peer = c?.a("peers")?.firstOrNull() as? JObj
        val a = c?.o("interface")?.o("addresses")
        if (peer == null || peer.s("public_key").isEmpty() || a == null || a.s("v4").isEmpty()) throw IllegalStateException("unexpected answer")
        return jobj("privateKey" to privateKey, "peerKey" to peer.s("public_key"), "v4" to a.s("v4"), "v6" to a.s("v6"), "reserved" to JArr(B64.decodeBytes(c.s("client_id")).take(3).map { it.toInt() and 255 }))
    }

    fun profileFor(acc: JObj, host: String, port: Int): JObj = LinkParser.parseLink(LinkBuilder.build(jobj(
        "protocol" to "wireguard", "name" to "WARP", "address" to host, "port" to port,
        "wg" to jobj("privateKey" to acc.s("privateKey"), "publicKey" to acc.s("peerKey"), "addresses" to JArr(listOf(acc.s("v4"), acc.s("v6")).filter { it.isNotEmpty() }), "mtu" to 1280, "reserved" to (acc.a("reserved") ?: JArr()), "noise" to true)
    )))

    fun candidates(n: Int): List<Pair<String, Int>> {
        val out = LinkedHashMap<String, Int>()
        var i = 0
        while (out.size < n && i < n * 20) { val h = "${NETS[i % NETS.size]}.${1 + rnd.nextInt(254)}"; if (!out.containsKey(h)) out[h] = if (out.size < 4) PORTS[out.size] else PORTS[rnd.nextInt(PORTS.size)]; i++ }
        return out.map { Pair(it.key, it.value) }
    }
}
