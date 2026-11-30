package expo.modules.adachatgpt

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigInteger
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.RSAPublicKeySpec

private val compactSegment = Regex("[A-Za-z0-9_-]+")

private fun decodeSegment(value: String): ByteArray {
    require(compactSegment.matches(value))
    return Base64.decode(value, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
}

private fun JSONObject.requiredString(name: String): String =
    (get(name) as String).also { require(it.isNotBlank()) }

private fun JSONArray.strings(): List<String> = (0 until length()).map { get(it) as String }

private fun JSONObject.numericDate(name: String): Long {
    val value = get(name)
    require(value is Number)
    val seconds = value.toDouble()
    require(seconds.isFinite() && seconds >= 0 && seconds == value.toLong().toDouble())
    return value.toLong()
}

/** The caller supplies keys obtained from the discovery document of the pinned issuer. */
internal fun verifyChatGptIdToken(
    idToken: String,
    client: String,
    nonce: String?,
    expectedSubject: String?,
    jwks: JSONObject,
): JSONObject {
    try {
        require(idToken.length in 1..65536 && client.isNotBlank())
        val parts = idToken.split('.', limit = 4)
        require(parts.size == 3)
        val header = JSONObject(decodeSegment(parts[0]).toString(Charsets.UTF_8))
        require(header.requiredString("alg") == "RS256" && !header.has("crit") && !header.has("b64"))
        val keyId = header.requiredString("kid")
        val keys = jwks.getJSONArray("keys")
        val key = (0 until keys.length()).mapNotNull { keys.optJSONObject(it) }
            .single { it.opt("kid") == keyId }
        require(key.requiredString("kty") == "RSA")
        require(!key.has("use") || key.get("use") == "sig")
        require(!key.has("alg") || key.get("alg") == "RS256")
        require(!key.has("key_ops") || "verify" in key.getJSONArray("key_ops").strings())

        val modulus = BigInteger(1, decodeSegment(key.requiredString("n")))
        val exponent = BigInteger(1, decodeSegment(key.requiredString("e")))
        require(modulus.bitLength() in 2048..8192 && exponent.bitLength() in 2..32 && exponent.testBit(0))
        val rsaKey = KeyFactory.getInstance("RSA").generatePublic(RSAPublicKeySpec(modulus, exponent))
        val signature = Signature.getInstance("SHA256withRSA")
        signature.initVerify(rsaKey)
        signature.update((parts[0] + "." + parts[1]).toByteArray(Charsets.US_ASCII))
        require(signature.verify(decodeSegment(parts[2])))

        val claims = JSONObject(decodeSegment(parts[1]).toString(Charsets.UTF_8))
        require(claims.requiredString("iss") == "https://auth.openai.com")
        val audience = when (val aud = claims.get("aud")) {
            is String -> listOf(aud)
            is JSONArray -> aud.strings()
            else -> emptyList()
        }
        require(client in audience)
        if (audience.size > 1 || claims.has("azp")) require(claims.requiredString("azp") == client)
        val now = System.currentTimeMillis() / 1000
        val issued = claims.numericDate("iat")
        val expires = claims.numericDate("exp")
        require(expires > now && expires > issued && issued <= now + 60)
        require(!claims.has("nbf") || claims.numericDate("nbf") <= now + 60)
        if (nonce != null) require(nonce.isNotBlank() && claims.requiredString("nonce") == nonce)
        val subject = claims.requiredString("sub")
        require(expectedSubject == null || subject == expectedSubject)
        return claims
    } catch (_: Exception) {
        // JSON and crypto providers may include their input in exception messages.
        throw IllegalStateException("ChatGPT 身份验证失败，请重新登录。")
    }
}
