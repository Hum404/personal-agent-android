package expo.modules.adachatgpt

import android.content.Context
import android.util.Base64
import org.json.JSONObject
import java.io.IOException
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.HttpsURLConnection

private const val ISSUER = "https://auth.openai.com"
private const val TOKEN = "$ISSUER/api/accounts/oauth/token"
private const val AUTHORIZE = "$ISSUER/api/accounts/authorize"
private const val RESOURCE = "https://api.openai.com/v1"
private const val DISCOVERY = "$ISSUER/.well-known/openid-configuration"
private const val REQUIRED_SCOPE = "chatgpt.tokens.use.direct"
private const val SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
private const val DYNAMIC = "dynamic_agent_client"
private fun JSONObject.string(key: String) = (opt(key) as? String).orEmpty()
private fun JSONObject.hasPlan() = string("scope").split(' ').contains(REQUIRED_SCOPE)
private fun form(values: Map<String, String>): String = values.entries.joinToString("&") {
    URLEncoder.encode(it.key, "UTF-8") + "=" + URLEncoder.encode(it.value, "UTF-8")
}

private class OAuthFailure(val status: Int, val code: String) :
    IOException("ChatGPT 授权服务返回 HTTP " + status + "。")

private fun request(url: String, fields: Map<String, String>? = null): JSONObject {
    val conn = URL(url).openConnection() as HttpsURLConnection
    try {
        conn.instanceFollowRedirects = false
        conn.connectTimeout = 10000
        conn.readTimeout = 15000
        conn.useCaches = false
        conn.setRequestProperty("Accept", "application/json")
        if (fields != null) {
            conn.requestMethod = "POST"
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
            conn.outputStream.use { it.write(form(fields).toByteArray(Charsets.UTF_8)) }
        }
        val status = conn.responseCode
        val ok = status in 200..299
        val stream = if (ok) conn.inputStream else conn.errorStream
        val body = stream?.buffered()?.use { input ->
            val out = java.io.ByteArrayOutputStream()
            val chunk = ByteArray(8192)
            while (true) {
                val n = input.read(chunk)
                if (n == -1) break
                check(out.size() + n <= 1048576) { "ChatGPT 授权服务响应过大。" }
                out.write(chunk, 0, n)
            }
            out.toString("UTF-8")
        }.orEmpty()
        if (!ok) {
            val obj = runCatching { JSONObject(body) }.getOrNull()
            val error = obj?.opt("error")
            val code = (error as? String) ?: (error as? JSONObject)?.string("code").orEmpty()
            throw OAuthFailure(status, code)
        }
        if (body.isBlank()) return JSONObject()
        return runCatching { JSONObject(body) }.getOrElse { error("ChatGPT 授权服务响应格式有误。") }
    } finally {
        conn.disconnect()
    }
}

private fun discovery(): JSONObject {
    val metadata = request(DISCOVERY)
    check(metadata.string("issuer") == ISSUER && metadata.string("authorization_endpoint") == AUTHORIZE &&
        metadata.string("token_endpoint") == TOKEN) { "ChatGPT 身份服务配置未通过验证。" }
    return metadata
}

private fun providerEndpoint(metadata: JSONObject, name: String): String {
    val endpoint = java.net.URI(metadata.string(name))
    check(endpoint.scheme == "https" && endpoint.rawAuthority == "auth.openai.com" &&
        endpoint.rawQuery == null && endpoint.rawFragment == null && endpoint.path.startsWith("/")) {
        "ChatGPT 身份服务地址未通过验证。"
    }
    return endpoint.toString()
}

private fun signingKeys(): JSONObject = request(providerEndpoint(discovery(), "jwks_uri"))
private fun encoded(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP or Base64.NO_PADDING or Base64.URL_SAFE)
private val rng = SecureRandom()
private fun random(): String = encoded(ByteArray(32).also(rng::nextBytes))

private fun tokenSession(reply: JSONObject, previous: JSONObject?, nonce: String): JSONObject {
    check(reply.string("token_type").equals("Bearer", ignoreCase = true) && reply.string("access_token").isNotBlank()) {
        "ChatGPT 返回的会话无效。"
    }
    val lifetime = reply.optLong("expires_in", 0)
    check(lifetime > 0 && lifetime <= (Long.MAX_VALUE - System.currentTimeMillis()) / 1000) { "ChatGPT 授权有效期无效。" }
    return JSONObject().apply {
        put("access", reply.string("access_token"))
        put("refresh", reply.string("refresh_token").ifBlank { previous?.string("refresh").orEmpty() })
        put("idToken", reply.string("id_token").ifBlank { previous?.string("idToken").orEmpty() })
        put("nonce", nonce)
        put("scope", if (reply.has("scope")) reply.string("scope") else previous?.string("scope").orEmpty())
        put("expires", System.currentTimeMillis() + lifetime * 1000)
    }
}

class ChatGptAuth(context: Context) {
    private val vault = ChatGptVault(context.applicationContext)
    private var ownedLogin: ChatGptCallback? = null
    // State and rotating refresh credentials are serialized even if Expo creates overlapping module instances.
    private companion object {
        val stateLock = Any()
        val loginLock = Any()
        val pending = AtomicReference<ChatGptCallback?>()
    }

    fun accounts(): List<Map<String, String>> = synchronized(stateLock) {
        val accounts = vault.read().getJSONObject("accounts")
        accounts.keys().asSequence().map { id ->
            val r = accounts.getJSONObject(id)
            mapOf("id" to id, "label" to (r.string("email").ifBlank { "ChatGPT 账户" } + " · " + r.string("label")))
        }.toList()
    }

    fun activeAccountId(): String? = synchronized(stateLock) { vault.read().string("active").ifBlank { null } }

    fun connected(): Boolean = synchronized(stateLock) {
        val state = vault.read()
        val session = state.getJSONObject("accounts").optJSONObject(state.string("active"))?.optJSONObject("session")
        session != null && session.hasPlan() && (session.string("refresh").isNotEmpty() ||
            session.optLong("expires") > System.currentTimeMillis())
    }

    fun signIn(openBrowser: (String) -> Unit): Boolean {
        val selected = synchronized(stateLock) { vault.read().string("last").ifBlank { null } }
        return signIn(selected, openBrowser)
    }

    fun signIn(accountId: String?, openBrowser: (String) -> Unit): Boolean {
        val listener = ChatGptCallback()
        synchronized(loginLock) {
            if (!pending.compareAndSet(null, listener)) {
                listener.close()
                error("已有 ChatGPT 登录正在进行。")
            }
            ownedLogin = listener
        }
        try {
            val (host, account) = synchronized(stateLock) {
                val state = vault.read()
                val hostId = state.string("host").ifBlank {
                    val id = "urn:uuid:" + UUID.randomUUID()
                    vault.write(state.put("host", id))
                    id
                }
                val saved = accountId?.let { state.getJSONObject("accounts").optJSONObject(it) ?: error("找不到所选 ChatGPT 账户。") }
                hostId to saved
            }
            val state = random()
            val verifier = random()
            val nonce = random()
            val params = linkedMapOf(
                "response_type" to "code", "client_id" to (accountId ?: DYNAMIC), "scope" to SCOPES,
                "resource" to RESOURCE, "ext_agent_host_id" to host, "state" to state, "nonce" to nonce,
                "redirect_uri" to listener.redirect, "code_challenge_method" to "S256",
                "code_challenge" to encoded(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray())),
            )
            if (account == null) params["agent_name_hint"] = "Ada"
            else {
                val previous = account.optJSONObject("session")
                previous?.string("idToken")?.takeIf { it.isNotBlank() }?.let { params["id_token_hint"] = it }
                if (previous != null && !previous.hasPlan()) params["prompt"] = "consent"
                account.string("email").takeIf { it.isNotBlank() }?.let { params["login_hint"] = it }
            }
            check(pending.get() === listener) { "ChatGPT 登录已取消。" }
            try {
                openBrowser(AUTHORIZE + "?" + form(params))
            } catch (_: Exception) {
                error("无法打开系统浏览器，请安装或启用浏览器后重试。")
            }
            val result = listener.await(state)
            check("error" !in result) { if (result["error"] == "access_denied") "你没有授权 Ada 使用此 ChatGPT 账户。" else "ChatGPT 登录未完成。" }
            val client = result["client_id"] ?: accountId
            check(client != null && client != DYNAMIC && client.matches(Regex("[A-Za-z0-9._:-]{1,256}")) &&
                (accountId == null || client == accountId)) { "ChatGPT 未返回匹配的应用注册信息。" }
            val code = result["code"].orEmpty()
            check(code.isNotBlank()) { "ChatGPT 未返回授权码。" }
            check(pending.get() === listener) { "ChatGPT 登录已取消。" }
            val reply = request(TOKEN, mapOf("grant_type" to "authorization_code", "client_id" to client,
                "code" to code, "code_verifier" to verifier, "redirect_uri" to listener.redirect, "resource" to RESOURCE))
            val claims = verifyChatGptIdToken(reply.string("id_token"), client, nonce, account?.string("subject"), signingKeys())
            val session = tokenSession(reply, null, nonce)
            synchronized(stateLock) {
                synchronized(loginLock) {
                    check(pending.get() === listener) { "ChatGPT 登录已取消。" }
                    val store = vault.read()
                    val registrations = store.getJSONObject("accounts")
                    val saved = registrations.optJSONObject(client)
                    val sub = claims.getString("sub")
                    check(saved == null || saved.string("subject") == sub) { "ChatGPT 登录身份不匹配。" }
                    val registration = (saved ?: JSONObject().put("label", (registrations.length() + 1).toString()))
                        .put("subject", sub).put("session", session)
                    registration.remove("rotation")
                    claims.string("email").takeIf { it.isNotBlank() }?.let { registration.put("email", it) }
                    registrations.put(client, registration)
                    if (session.hasPlan() || store.string("active").isEmpty()) store.put("active", client)
                    store.put("last", store.string("active"))
                    vault.write(store)
                }
            }
            return session.hasPlan()
        } catch (e: Exception) {
            if (pending.get() !== listener) error("ChatGPT 登录已取消。")
            throw e
        } finally {
            synchronized(loginLock) {
                pending.compareAndSet(listener, null)
                if (ownedLogin === listener) ownedLogin = null
            }
            listener.close()
        }
    }

    fun cancelLogin() {
        synchronized(loginLock) {
            ownedLogin?.let { if (pending.compareAndSet(it, null)) it.close() }
            ownedLogin = null
        }
    }

    fun access(expectedAccountId: String? = null): String = synchronized(stateLock) {
        val store = vault.read()
        val active = store.string("active")
        check(expectedAccountId == null || expectedAccountId == active) { "当前 ChatGPT 账户已切换，请重新选择模型。" }
        val account = store.getJSONObject("accounts").optJSONObject(active)
        val old = account?.optJSONObject("session")
        check(account != null && old != null && old.hasPlan()) { "请先登录 ChatGPT 并授权使用套餐额度。" }
        val pendingRotation = account.optJSONObject("rotation")
        if (pendingRotation == null && old.optLong("expires") > System.currentTimeMillis() + 60000) return@synchronized old.getString("access")
        val refresh = old.string("refresh")
        check(refresh.isNotBlank()) { "ChatGPT 登录已过期，请使用原账户重新登录。" }
        val updated = pendingRotation ?: try {
            val reply = request(TOKEN, mapOf("grant_type" to "refresh_token", "client_id" to active, "refresh_token" to refresh, "resource" to RESOURCE))
            // Receipt consumes the old refresh token. Save its replacement before another network operation.
            tokenSession(reply, old, old.getString("nonce")).also {
                it.put("verifyId", reply.string("id_token").isNotBlank())
                account.put("rotation", it)
                vault.write(store)
            }
        } catch (e: OAuthFailure) {
            if (e.code in setOf("invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired",
                    "refresh_token_invalidated", "refresh_token_reused")) {
                account.remove("session")
                vault.write(store)
                error("ChatGPT 登录已过期，请使用原账户重新登录。")
            }
            throw e
        }
        if (updated.optBoolean("verifyId")) {
            val claims = verifyChatGptIdToken(updated.getString("idToken"), active, null, account.getString("subject"), signingKeys())
            check(!claims.has("nonce") || claims.string("nonce") == old.getString("nonce")) { "ChatGPT 刷新凭据校验失败。" }
        }
        updated.remove("verifyId")
        account.remove("rotation")
        account.put("session", updated)
        vault.write(store)
        check(updated.hasPlan()) { "ChatGPT 套餐使用权限已取消，请重新授权。" }
        if (pendingRotation != null && updated.optLong("expires") <= System.currentTimeMillis()) {
            return@synchronized access(expectedAccountId)
        }
        check(updated.optLong("expires") > System.currentTimeMillis()) { "ChatGPT 返回的授权已过期，请重试。" }
        updated.getString("access")
    }

    fun signOut() {
        synchronized(loginLock) { pending.getAndSet(null)?.close() }
        synchronized(stateLock) {
            val state = vault.read()
            val client = state.string("active")
            val account = state.getJSONObject("accounts").optJSONObject(client) ?: return
            val refresh = (account.optJSONObject("rotation") ?: account.optJSONObject("session"))?.string("refresh").orEmpty()
            var revoked = refresh.isBlank()
            try {
                if (refresh.isNotBlank()) {
                    for (attempt in 0..1) {
                        try {
                            val endpoint = providerEndpoint(discovery(), "revocation_endpoint")
                            request(endpoint, mapOf("client_id" to client, "token" to refresh, "token_type_hint" to "refresh_token"))
                            revoked = true
                            break
                        } catch (e: Exception) {
                            if (attempt == 1 || (e is OAuthFailure && e.status < 500)) break
                            Thread.sleep(300)
                        }
                    }
                }
            } finally {
                account.remove("session")
                account.remove("rotation")
                state.remove("active")
                state.put("last", client)
                vault.write(state)
            }
            check(revoked) { "本机已退出。未能确认远端撤销，你可以在 ChatGPT 设置中断开 Ada。" }
        }
    }
}
