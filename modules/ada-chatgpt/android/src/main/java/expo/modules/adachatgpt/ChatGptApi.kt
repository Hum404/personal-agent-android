package expo.modules.adachatgpt

import java.io.EOFException
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.ResponseBody
import okio.BufferedSource
import okio.ByteString.Companion.encodeUtf8
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

class ChatGptApiException(
  val statusCode: Int,
  message: String,
  val serviceCode: String? = null,
  val parameter: String? = null,
  val requestId: String? = null
) : IOException(message)

class ChatGptApi internal constructor(private val client: OkHttpClient) {
  constructor() : this(
    OkHttpClient.Builder()
      .followRedirects(false)
      .followSslRedirects(false)
      .retryOnConnectionFailure(false)
      .connectTimeout(15, TimeUnit.SECONDS)
      .readTimeout(75, TimeUnit.SECONDS)
      .callTimeout(180, TimeUnit.SECONDS)
      .build()
  )

  private val active = mutableMapOf<Any, Call>()

  fun listModels(accessToken: String, isCancelled: () -> Boolean = { false }): List<String> {
    val request = requestFor("https://api.openai.com/v1/models", accessToken)
      .header("Accept", "application/json")
      .build()
    return execute(Any(), request, isCancelled) { _, body ->
      val source = body.source()
      if (source.request(MAX_CATALOG_BYTES + 1)) throw IOException("ChatGPT 模型目录过大。")
      val models = JSONObject(source.readUtf8()).getJSONArray("models")
      val slugs = linkedSetOf<String>()
      for (index in 0 until models.length()) {
        val entry = models.optJSONObject(index) ?: continue
        val slug = entry.opt("slug") as? String ?: continue
        if (entry.optString("visibility") == "list" && slug.isNotBlank()) slugs.add(slug)
      }
      slugs.toList()
    }
  }

  fun reply(
    accessToken: String,
    model: String,
    instructions: String,
    messages: List<Map<String, String>>,
    requestId: String,
    isCancelled: () -> Boolean = { false }
  ): String {
    require(model.isNotBlank() && requestId.isNotBlank()) { "请选择 ChatGPT 模型后重试。" }
    require(messages.isNotEmpty()) { "请输入消息。" }
    val input = JSONArray()
    for (message in messages.takeLast(24)) {
      val role = message["role"]
      val content = message["content"]
      require((role == "user" || role == "assistant") && content != null) { "对话格式无效。" }
      input.put(JSONObject().put("role", role).put("content", content.take(12_000)))
    }
    val payload = JSONObject()
      .put("model", model)
      .put("instructions", instructions)
      .put("input", input)
      .put("stream", true)
      .put("store", false)
    val request = requestFor("https://api.openai.com/v1/responses", accessToken)
      .header("Accept", "text/event-stream")
      .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
      .build()
    return execute(requestId, request, isCancelled, ::completedText)
  }

  fun cancel(requestId: String) {
    synchronized(active) { active[requestId]?.cancel() }
  }

  fun cancelAll() {
    synchronized(active) { active.values.forEach { it.cancel() } }
  }

  private fun requestFor(url: String, accessToken: String): Request.Builder {
    require(accessToken.isNotBlank() && accessToken.none { it <= ' ' || it >= '\u007f' }) {
      "ChatGPT 凭据无效，请重新连接。"
    }
    return Request.Builder().url(url).header("Authorization", "Bearer $accessToken")
  }

  private fun <T> execute(
    id: Any,
    request: Request,
    isCancelled: () -> Boolean,
    parse: (Response, ResponseBody) -> T
  ): T {
    val call = client.newCall(request)
    if (request.method == "GET") call.timeout().timeout(30, TimeUnit.SECONDS)
    synchronized(active) {
      check(!active.containsKey(id)) { "该请求正在进行中。" }
      active[id] = call
    }
    try {
      if (isCancelled()) throw IOException("请求已取消。")
      return call.execute().use { response ->
        if (!response.isSuccessful) throw httpError(response)
        val body = response.body ?: throw IOException("ChatGPT 没有返回数据。")
        val result = parse(response, body)
        if (call.isCanceled() || isCancelled()) throw IOException("请求已取消。")
        result
      }
    } catch (error: ChatGptApiException) {
      throw error
    } catch (error: InterruptedIOException) {
      if (isCancelled()) throw IOException("请求已取消。", error)
      throw IOException("等待 ChatGPT 响应超时，请重试。", error)
    } catch (error: JSONException) {
      throw IOException("ChatGPT 返回的数据格式无效，请重试。", error)
    } catch (error: IOException) {
      if (isCancelled() || call.isCanceled()) throw IOException("请求已取消。", error)
      throw error
    } finally {
      synchronized(active) { active.remove(id) }
    }
  }

  private fun httpError(response: Response): ChatGptApiException {
    // Admission failures can be plain text or a {detail} object; keep the HTTP status in either case.
    val detail = try {
      JSONObject(response.peekBody(65_536).string()).optJSONObject("error")
    } catch (_: JSONException) {
      null
    } catch (_: IOException) {
      null
    }
    val code = detail?.opt("code") as? String
    val message = planErrorMessage(code) ?: when (response.code) {
      401 -> "ChatGPT 未接受当前登录凭据，请检查帐号和套餐授权。"
      403 -> "当前帐号、地区或访问权限无法使用此 ChatGPT 套餐请求。"
      429 -> "ChatGPT 使用已达限额或请求过于频繁，请稍后重试。"
      503 -> "ChatGPT 套餐服务暂时不可用，请稍后再试。"
      else -> "ChatGPT 服务返回 HTTP " + response.code + "，请稍后重试。"
    }
    return ChatGptApiException(response.code, message, code, detail?.opt("param") as? String, response.header("x-request-id"))
  }

  private fun planErrorMessage(code: String?): String? = when (code) {
    "subscription_sharing_usage_limit_exceeded" -> "已达到 ChatGPT 用量限制，请在 ChatGPT 的用量设置中查看。"
    "subscription_sharing_usage_unavailable", "subscription_sharing_user_unavailable" ->
      "ChatGPT 暂时无法核实帐号或可用额度，请稍后再试。"
    "subscription_sharing_user_not_eligible" -> "当前帐号或工作区不支持在 Ada 中使用 ChatGPT 套餐。"
    "subscription_sharing_unsupported_capability" -> "当前套餐不支持此模型或请求功能。"
    "chatpass_v2_scope_not_authorized", "chatpass_v2_invalid_authorization_context" ->
      "当前授权不支持此操作，请在模型设置中检查 ChatGPT 连接。"
    else -> null
  }

  // Some gateways change the MIME header while forwarding OpenAI's original response body.
  // Use a bounded prefix to select a decoder; only completed Responses output may reach Ada.
  private fun completedText(response: Response, body: ResponseBody): String {
    val source = body.source()
    if (source.rangeEquals(0, BOM)) source.skip(BOM.size.toLong())
    val mime = body.contentType()
    val declaredStream = mime?.type == "text" && mime.subtype == "event-stream"
    return when (bodyKind(source, declaredStream)) {
      BodyKind.EVENTS -> readEvents(source)
      BodyKind.JSON -> {
        if (source.request(MAX_EVENT_BYTES + 1)) throw IOException("ChatGPT 返回的数据过大。")
        val document = JSONTokener(source.readUtf8())
        val json = document.nextValue() as? JSONObject ?: throw unexpectedBody(response, body)
        if (document.nextClean() != '\u0000') throw unexpectedBody(response, body)
        when {
          json.opt("object") == "response" -> finalText(json)
          json.opt("type") == "response.completed" -> finalText(json.getJSONObject("response"))
          !json.isNull("error") || json.opt("type") in setOf("error", "response.failed") -> throw streamError(json)
          json.opt("type") == "response.incomplete" -> throw IOException("ChatGPT 的回复未完成，请重试。")
          else -> throw unexpectedBody(response, body)
        }
      }
      BodyKind.UNKNOWN -> throw unexpectedBody(response, body)
    }
  }

  private enum class BodyKind { JSON, EVENTS, UNKNOWN }

  private fun bodyKind(source: BufferedSource, declaredStream: Boolean): BodyKind {
    val probe = source.peek()
    var remaining = 2048L
    while (remaining > 0 && probe.request(1)) {
      when (probe.buffer[0].toInt().toChar()) {
        '{' -> return BodyKind.JSON
        ' ', '\t', '\n', '\r' -> {
          probe.skip(1)
          remaining--
        }
        else -> {
          if (probe.rangeEquals(0, DATA_PREFIX) || probe.rangeEquals(0, EVENT_PREFIX)) return BodyKind.EVENTS
          val metadata = probe.buffer[0].toInt().toChar() == ':' ||
            probe.rangeEquals(0, ID_PREFIX) || probe.rangeEquals(0, RETRY_PREFIX)
          if (!metadata) return BodyKind.UNKNOWN
          if (declaredStream) return BodyKind.EVENTS
          val end = probe.indexOf(10, 0, remaining)
          if (end < 0) return BodyKind.UNKNOWN
          probe.skip(end + 1)
          remaining -= end + 1
        }
      }
    }
    return BodyKind.UNKNOWN
  }

  private fun unexpectedBody(response: Response, body: ResponseBody): IOException {
    val mime = body.contentType()?.let { it.type + "/" + it.subtype }
      ?.takeIf { it.matches(Regex("[a-z0-9][a-z0-9.+-]{0,23}/[a-z0-9][a-z0-9.+-]{0,47}")) }
      ?: "类型未知"
    return IOException("ChatGPT 返回了无法识别的响应（HTTP ${response.code}，$mime）。请检查网络或代理设置后重试。")
  }

  private fun streamError(json: JSONObject): IOException {
    val detail = json.optJSONObject("response")?.optJSONObject("error") ?: json.optJSONObject("error")
    val code = (detail?.opt("code") ?: json.opt("code")) as? String
    return IOException(planErrorMessage(code) ?: "ChatGPT 未能完成本次回复，请重试。")
  }

  // SSE dispatches data at a blank line, and multiple data fields form one JSON event.
  private fun readEvents(source: BufferedSource): String {
    val data = StringBuilder()
    val deltas = StringBuilder()
    while (!source.exhausted()) {
      val line = try {
        source.readUtf8LineStrict(MAX_EVENT_BYTES)
      } catch (_: EOFException) {
        // Okio's own exception includes a preview of the line; keep conversation content private.
        throw IOException("ChatGPT 流式数据行不完整或过大，请重试。")
      }
      if (line.startsWith("data:")) {
        if (data.isNotEmpty()) data.append('\n')
        data.append(line.substring(5).removePrefix(" "))
        if (data.length > MAX_EVENT_BYTES) throw IOException("ChatGPT 的响应事件过大。")
        continue
      }
      if (line.isNotEmpty() || data.isEmpty()) continue
      val raw = data.toString()
      data.setLength(0)
      if (raw == "[DONE]") break
      val event = JSONObject(raw)
      when (event.getString("type")) {
        "response.output_text.delta" -> {
          val text = event.opt("delta") as? String ?: throw IOException("ChatGPT 返回的文本片段格式无效。")
          deltas.append(text)
          if (deltas.length > MAX_TEXT_LENGTH) throw IOException("ChatGPT 的回复过长。")
        }
        "response.refusal.delta", "response.refusal.done" -> throw IOException("ChatGPT 无法完成这项请求。")
        "response.failed", "error" -> throw streamError(event)
        "response.incomplete" -> throw IOException("ChatGPT 的回复未完成，请重试。")
        "response.completed" -> return finalText(event.getJSONObject("response"), deltas)
      }
    }
    throw IOException("连接在 ChatGPT 回复完成前中断，请重试。")
  }

  private fun finalText(response: JSONObject, deltas: CharSequence = ""): String {
    if (!response.isNull("error")) throw streamError(response)
    if (response.opt("status") != "completed" || !response.isNull("incomplete_details")) {
      throw IOException("ChatGPT 的回复未完成，请重试。")
    }
    val text = if (response.has("output")) outputText(response.getJSONArray("output")) else deltas.toString()
    if (text.isBlank()) throw IOException("ChatGPT 没有返回文本。")
    if (text.length > MAX_TEXT_LENGTH) throw IOException("ChatGPT 的回复过长。")
    return text
  }

  private fun outputText(items: JSONArray): String = buildString {
    for (index in 0 until items.length()) {
      val item = items.getJSONObject(index)
      if (item.optString("type") != "message" || item.optString("role") != "assistant") continue
      if (item.has("status") && item.opt("status") != "completed") throw IOException("ChatGPT 的回复未完成，请重试。")
      val parts = item.getJSONArray("content")
      for (partIndex in 0 until parts.length()) {
        val part = parts.getJSONObject(partIndex)
        when (part.optString("type")) {
          "output_text" -> append(part.opt("text") as? String ?: throw IOException("ChatGPT 返回的文本格式无效。"))
          "refusal" -> throw IOException("ChatGPT 无法完成这项请求。")
        }
      }
    }
  }

  private companion object {
    val BOM = "\uFEFF".encodeUtf8()
    val DATA_PREFIX = "data:".encodeUtf8()
    val EVENT_PREFIX = "event:".encodeUtf8()
    val ID_PREFIX = "id:".encodeUtf8()
    val RETRY_PREFIX = "retry:".encodeUtf8()
    const val MAX_CATALOG_BYTES = 12L * 1024 * 1024
    const val MAX_EVENT_BYTES = 4L * 1024 * 1024
    const val MAX_TEXT_LENGTH = 256 * 1024
  }
}
