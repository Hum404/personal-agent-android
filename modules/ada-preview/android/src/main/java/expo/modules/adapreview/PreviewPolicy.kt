package expo.modules.adapreview

import java.net.URI
import java.net.URLDecoder
import java.util.Locale
import kotlin.io.encoding.Base64
import kotlin.io.encoding.ExperimentalEncodingApi

private val bingPages = setOf("bing.com", "www.bing.com", "cn.bing.com")
private val mapsPages = setOf("google.com", "www.google.com", "maps.google.com")
private val bingCdn = setOf("r.bing.com", "r.bing.net", "s.cn.bing.net", "th.bing.com",
    "tse1.mm.bing.net", "tse2.mm.bing.net", "tse3.mm.bing.net", "tse4.mm.bing.net")
private val tileHosts = setOf("mt0.google.com", "mt1.google.com", "mt2.google.com", "mt3.google.com",
    "khms0.google.com", "khms1.google.com")
private val specialSuffixes = setOf("localhost", "local", "localdomain", "internal", "intranet", "home", "lan",
    "corp", "private", "arpa", "onion", "i2p", "alt", "test", "invalid", "example")
private val trackingKeys = setOf("gclid", "dclid", "fbclid", "msclkid", "yclid", "gbraid", "wbraid",
    "mc_cid", "mc_eid", "_gl", "_ga", "igshid")
private val unsafeEscape = Regex("%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)", RegexOption.IGNORE_CASE)
private val ambiguousPath = Regex("%(?:25|2f|2e|3f|23)", RegexOption.IGNORE_CASE)
private val nestedScheme = Regex("(?:[a-z][a-z0-9+.-]*://|(?:javascript|data|intent|file|mailto):)", RegexOption.IGNORE_CASE)
private val publicName = Regex("(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}")

private fun parseHttps(raw: String): URI? {
    if (raw.length !in 1..8192 || raw.any { it <= ' ' || it == '\\' || it.isISOControl() } ||
        unsafeEscape.containsMatchIn(raw)) return null
    val uri = try { URI(raw) } catch (_: java.net.URISyntaxException) { return null }
    val host = uri.host ?: return null
    if (!uri.scheme.equals("https", true) || uri.rawUserInfo != null ||
        !(uri.rawAuthority.equals(host, true) || uri.rawAuthority.equals("$host:443", true))) return null
    val path = uri.rawPath.orEmpty()
    if (ambiguousPath.containsMatchIn(path) || path.contains("//") || path.split('/').any { it == "." || it == ".." }) return null
    return uri
}

private val URI.name: String get() = host.lowercase(Locale.ROOT)
private fun decode(value: String) = URLDecoder.decode(value, "UTF-8")
private fun hasPath(path: String, base: String) = path == base || path.startsWith("$base/")
private val rejectedMapSegments = setOf("url", "redirect", "login", "signin", "accounts", "auth", "oauth",
    "oauth2", "identity", "billing", "payments", "log204", "gen_204")
private val mapCdnPaths = listOf("/mapfiles", "/maps", "/maps-api-v3", "/images/branding", "/_/mss/boq-maps")
private val credentialNames = setOf("accesskey", "accesstoken", "apikey", "key", "auth", "authorization", "authcode",
    "code", "bearer", "clientsecret", "credential", "credentialid", "idtoken", "jwttoken", "jwt", "oauthtoken",
    "pass", "passwd", "password", "refreshtoken", "secret", "session", "sessionid", "sessiontoken",
    "sid", "sig", "signature", "token", "samlresponse", "samlrequest", "xamzcredential",
    "xamzsecuritytoken", "xamzsignature", "xgoogcredential", "xgoogsignature")
private fun containsCredential(value: String): Boolean = value.split('&', ';', '?', '#').any {
    if (!it.contains('=')) return@any false
    val key = it.substringBefore('=').trim().lowercase(Locale.ROOT).replace("-", "").replace("_", "")
    key in credentialNames
}
private val redirectKeys = setOf("continue", "redirect", "redirect_uri", "returnurl", "targeturl", "next", "to")
private val nonArticleHosts = setOf("bing.com", "bing.net", "google.com", "gstatic.com", "googleapis.com",
    "googleadservices.com", "doubleclick.net", "google-analytics.com", "googlesyndication.com", "bingj.com",
    "aka.ms", "t.co", "localhost.direct", "lvh.me", "localtest.me", "nip.io", "sslip.io")
private val sensitiveRoots = setOf("login", "signin", "logout", "signout", "oauth", "oauth2", "admin", "auth",
    "account", "accounts", "redirect", "out", ".well-known")
private val anyEscape = Regex("%([0-9a-fA-F]{2})")

private fun isArticle(uri: URI): Boolean {
    val host = uri.name
    if (!publicName.matches(host) || host.length > 253 || host.split('.').any { it.startsWith("xn--") } ||
        host.substringAfterLast('.') in specialSuffixes ||
        nonArticleHosts.any { host == it || host.endsWith(".$it") }) return false
    if (uri.path.trimStart('/').substringBefore('/').lowercase(Locale.ROOT) in sensitiveRoots) return false
    for (component in listOf(uri.rawPath.orEmpty(), uri.rawQuery.orEmpty(), uri.rawFragment.orEmpty())) {
        var decoded = decode(component)
        for (depth in 0..2) {
            if (containsCredential(decoded) || nestedScheme.containsMatchIn(decoded) ||
                decoded.any { it == '\\' || it.isISOControl() }) return false
            if (!anyEscape.containsMatchIn(decoded)) break
            if (depth == 2) return false
            decoded = anyEscape.replace(decoded) { it.groupValues[1].toInt(16).toChar().toString() }
        }
    }
    return true
}

fun allowsArticle(resource: String, pinnedUrl: String): Boolean {
    val pin = parseHttps(pinnedUrl) ?: return false
    val next = parseHttps(resource) ?: return false
    return isArticle(pin) && pin.name == next.name && isArticle(next)
}

private fun publicMapPath(path: String): Boolean {
    val segments = path.lowercase(Locale.ROOT).split('/')
    return segments.none { it in rejectedMapSegments || it.startsWith("authenticationservice.") }
}

enum class PreviewProvider {
    SEARCH, MAPS;

    companion object {
        fun fromInitial(url: String): PreviewProvider? = entries.firstOrNull { it.allowsPage(url) }
    }

    fun allowsPage(url: String): Boolean {
        val uri = parseHttps(url) ?: return false
        if (uri.rawQuery.orEmpty().split('&').any { decode(it.substringBefore('=')).lowercase(Locale.ROOT) in redirectKeys }) return false
        return when (this) {
            SEARCH -> uri.name in bingPages && uri.rawPath == "/search"
            MAPS -> uri.name in mapsPages && hasPath(uri.path, "/maps") && publicMapPath(uri.path)
        }
    }

    fun allowsResource(url: String): Boolean {
        if (allowsPage(url)) return true
        val uri = parseHttps(url) ?: return false
        val path = uri.path
        return when (this) {
            SEARCH -> (uri.name in bingPages || uri.name in bingCdn) &&
                (path == "/favicon.ico" || path == "/th" || hasPath(path, "/th/id") ||
                    hasPath(path, "/rp") || hasPath(path, "/rs") ||
                    (uri.name in bingPages && path.startsWith("/rb/") && path.endsWith(".css", true)))
            MAPS -> publicMapPath(path) && when (uri.name) {
                "www.google.com" -> hasPath(path, "/maps/vt") || hasPath(path, "/images/branding")
                "maps.google.com" -> hasPath(path, "/maps/vt")
                "maps.googleapis.com" -> hasPath(path, "/maps/api") || hasPath(path, "/maps/vt") || hasPath(path, "/maps/_")
                "maps.gstatic.com", "www.gstatic.com" -> mapCdnPaths.any { hasPath(path, it) }
                "fonts.googleapis.com" -> path == "/css" || path == "/css2"
                "fonts.gstatic.com" -> hasPath(path, "/s")
                in tileHosts -> hasPath(path, "/vt") || hasPath(path, "/kh")
                else -> false
            }
        }
    }

    @OptIn(ExperimentalEncodingApi::class)
    fun externalResult(rawUrl: String): String? {
        val initial = parseHttps(rawUrl) ?: return null
        val target = if (this == SEARCH && initial.name in bingPages && initial.rawPath == "/ck/a") {
            val encoded = initial.rawQuery.orEmpty().split('&')
                .filter { it.substringBefore('=') == "u" }.singleOrNull()?.substringAfter('=') ?: return null
            val value = decode(encoded)
            val destination = if (value.startsWith("a1")) {
                try { Base64.UrlSafe.withPadding(Base64.PaddingOption.PRESENT_OPTIONAL).decode(value.drop(2)).decodeToString(throwOnInvalidSequence = true) }
                catch (_: IllegalArgumentException) { return null }
                catch (_: java.nio.charset.CharacterCodingException) { return null }
            } else value
            parseHttps(destination) ?: return null
        } else initial
        val host = target.name
        if (!isArticle(target)) return null
        val params = target.rawQuery.orEmpty().split('&').filter { param ->
            val key = decode(param.substringBefore('=')).lowercase(Locale.ROOT)
            param.isNotBlank() && !key.startsWith("utm_") && key !in trackingKeys
        }
        return buildString {
            append("https://").append(host).append(target.rawPath.orEmpty())
            if (params.isNotEmpty()) append('?').append(params.joinToString("&"))
            target.rawFragment?.let { append('#').append(it) }
        }
    }
}
