package hev.htproxy

/**
 * JNI entry points of hev-socks5-tunnel (libhev-socks5-tunnel.so). The library registers
 * its native methods on this exact class name, so package and name must not change.
 */
object TProxyService {
    init {
        System.loadLibrary("hev-socks5-tunnel")
    }

    @JvmStatic
    external fun TProxyStartService(configPath: String, fd: Int): Boolean

    @JvmStatic
    external fun TProxyStopService(): Boolean

    @JvmStatic
    external fun TProxyIsRunning(): Boolean

    /** [tx_packets, tx_bytes, rx_packets, rx_bytes] */
    @JvmStatic
    external fun TProxyGetStats(): LongArray?
}
