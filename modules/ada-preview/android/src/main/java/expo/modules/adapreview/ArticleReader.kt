package expo.modules.adapreview

import android.webkit.WebResourceResponse
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayInputStream
import java.io.IOException
import java.net.InetAddress
import java.net.Proxy
import java.net.URI
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit

// A tapped article is read without browser cookies, app headers, authentication or scripts.
internal class ArticleReader {
  private val client = OkHttpClient.Builder()
    .proxy(Proxy.NO_PROXY)
    .dns(object : Dns {
      override fun lookup(hostname: String): List<InetAddress> =
        Dns.SYSTEM.lookup(hostname).also { addresses ->
          if (addresses.isEmpty() || addresses.any { !publicAddress(it) }) {
            throw UnknownHostException("该网站不是公共网络地址")
          }
        }
    })
    .followRedirects(false).followSslRedirects(false)
    .callTimeout(20, TimeUnit.SECONDS)
    .build()

  fun read(original: String, pin: String, document: Boolean): WebResourceResponse {
    var current = original
    try {
      repeat(5) {
        if (!allowsArticle(current, pin)) return unavailable()
        val request = Request.Builder().url(current).get().build()
        val response = client.newCall(request).execute()
        if (response.isRedirect) {
          val location = response.use { it.header("Location") } ?: return unavailable()
          current = URI(current).resolve(location).toString()
        } else {
          val body = response.body
          val type = body?.contentType()
          val mime = type?.let { "${it.type}/${it.subtype}" }
          val readable = if (document) mime in setOf("text/html", "application/xhtml+xml", "text/plain")
            else mime == "text/css" || mime?.startsWith("image/") == true || mime?.startsWith("font/") == true
          if (!response.isSuccessful || body == null || !readable ||
            response.header("Content-Disposition")?.contains("attachment", ignoreCase = true) == true) {
            response.close()
            return unavailable()
          }
          val headers = mapOf(
            "Content-Security-Policy" to "default-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
            "Referrer-Policy" to "no-referrer", "X-Content-Type-Options" to "nosniff", "Cache-Control" to "no-store"
          )
          return WebResourceResponse(mime, type?.charset()?.name(), 200, "OK", headers, body.byteStream())
        }
      }
    } catch (_: IOException) {
      return unavailable()
    } catch (_: IllegalArgumentException) {
      return unavailable()
    }
    return unavailable()
  }

  fun close() {
    client.dispatcher.cancelAll()
    client.connectionPool.evictAll()
  }

  companion object {
    internal fun publicAddress(address: InetAddress): Boolean {
      if (address.isAnyLocalAddress || address.isLoopbackAddress || address.isSiteLocalAddress ||
        address.isLinkLocalAddress || address.isMulticastAddress) return false
      val bytes = address.address.map { it.toInt() and 255 }
      if (bytes.size == 16) return bytes[0] in 0x20..0x3f &&
        !(bytes[0] == 0x20 && bytes[1] == 0x02) && // 6to4 embeds an arbitrary IPv4 target
        !(bytes[0] == 0x20 && bytes[1] == 1 && bytes[2] == 0 && bytes[3] == 0)
      val (a, b) = bytes
      return a in 1..223 && !(a == 100 && b in 64..127) && !(a == 192 && b == 0) &&
        !(a == 198 && b in 18..19)
    }

    internal fun unavailable() = WebResourceResponse(
      "text/plain", "UTF-8", 403, "Unavailable", mapOf("Cache-Control" to "no-store"),
      ByteArrayInputStream(ByteArray(0))
    )
  }
}
