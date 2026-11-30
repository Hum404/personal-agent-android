package expo.modules.adachatgpt

import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.InputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URI
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/** One ephemeral literal-loopback listener per PKCE attempt. No Android deep link is registered. */
internal class ChatGptCallback : Closeable {
    private val listener = ServerSocket().apply {
        bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 4)
        soTimeout = 1000
    }
    private val authority = "127.0.0.1:" + listener.localPort
    val redirect = "http://" + authority + "/auth/callback"
    @Volatile private var active: Socket? = null

    override fun close() {
        listener.close()
        active?.close()
    }

    fun await(expectedState: String): Map<String, String> {
        val deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(5)
        while (!listener.isClosed && System.nanoTime() < deadline) {
            val socket = try { listener.accept() } catch (_: SocketTimeoutException) { continue }
            active = socket
            val response = socket.use {
                if (listener.isClosed) return@use null
                it.soTimeout = 1500
                val args = try { parse(it.getInputStream(), expectedState, minOf(deadline, System.nanoTime() + TimeUnit.SECONDS.toNanos(3))) }
                    catch (_: Exception) { null }
                val status = if (args == null) "400 Bad Request" else "200 OK"
                val body = if (args == null) "Invalid request." else "Return to Ada to see the sign-in result."
                // A closed browser tab does not invalidate a valid callback.
                runCatching { it.getOutputStream().write(("HTTP/1.1 " + status + "\r\nCache-Control: no-store\r\n" +
                    "Referrer-Policy: no-referrer\r\nContent-Type: text/plain; charset=utf-8\r\n" +
                    "Connection: close\r\nContent-Length: " + body.length + "\r\n\r\n" + body).toByteArray()) }
                args
            }
            active = null
            if (response != null) return response
        }
        error(if (listener.isClosed) "ChatGPT 登录已取消。" else "等待浏览器授权超时，请重新登录。")
    }

    private fun parse(input: InputStream, state: String, deadline: Long): Map<String, String>? {
        val buffer = ByteArrayOutputStream()
        val reader = input.buffered()
        var last = 0
        while (buffer.size() < 32768 && System.nanoTime() < deadline) {
            val byte = reader.read()
            if (byte < 0) return null
            buffer.write(byte)
            last = (last shl 8) or byte
            if (last == 0x0d0a0d0a) break
        }
        if (last != 0x0d0a0d0a) return null
        val lines = buffer.toString("ISO-8859-1").split("\r\n")
        val target = lines.first().split(' ')
        if (target.size != 3 || target[0] != "GET" || !target[2].startsWith("HTTP/1.")) return null
        val hosts = lines.drop(1).filter { it.substringBefore(':').equals("Host", ignoreCase = true) }
        if (hosts.size != 1 || hosts[0].substringAfter(':').trim() != authority) return null
        val uri = URI(target[1])
        if (uri.isAbsolute || uri.rawAuthority != null || uri.rawPath != "/auth/callback" || uri.rawFragment != null) return null
        val fields = mutableMapOf<String, String>()
        for (pair in (uri.rawQuery ?: return null).split('&')) {
            val key = URLDecoder.decode(pair.substringBefore('='), "UTF-8")
            val value = URLDecoder.decode(pair.substringAfter('=', ""), "UTF-8")
            if (fields.put(key, value) != null) return null
        }
        return fields.takeIf { MessageDigest.isEqual(state.toByteArray(), fields["state"].orEmpty().toByteArray()) }
    }
}
