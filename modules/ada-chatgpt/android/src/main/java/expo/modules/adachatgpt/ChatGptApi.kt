package expo.modules.adachatgpt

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
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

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
    return execute(Any(), request, isCancelled) { body ->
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
    parse: (ResponseBody) -> T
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
        val result = parse(body)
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

  // SSE dispatches data at a blank line, and multiple data fields form one JSON event.
  private fun completedText(body: ResponseBody): String {
    if (body.contentType()?.subtype != "event-stream") throw IOException("ChatGPT 未返回流式响应。")
    val source = body.source()
    val data = StringBuilder()
    val deltas = StringBuilder()
    while (!source.exhausted()) {
      val line = source.readUtf8LineStrict(MAX_EVENT_BYTES)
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
          deltas.append(event.getString("delta"))
          if (deltas.length > MAX_TEXT_LENGTH) throw IOException("ChatGPT 的回复过长。")
        }
        "response.refusal.delta", "response.refusal.done" -> throw IOException("ChatGPT 无法完成这项请求。")
        "response.failed", "error" -> {
          val error = event.optJSONObject("response")?.optJSONObject("error") ?: event.optJSONObject("error")
          val code = error?.optString("code") ?: event.optString("code")
          throw IOException(planErrorMessage(code) ?: "ChatGPT 未能完成本次回复，请重试。")
        }
        "response.incomplete" -> throw IOException("ChatGPT 的回复未完成，请重试。")
        "response.completed" -> {
          val response = event.getJSONObject("response")
          if (response.optString("status") != "completed" || !response.isNull("error")) {
            throw IOException("ChatGPT 的回复未完成，请重试。")
          }
          val text = if (response.has("output")) outputText(response.getJSONArray("output")) else deltas.toString()
          if (text.isBlank()) throw IOException("ChatGPT 没有返回文本。")
          if (text.length > MAX_TEXT_LENGTH) throw IOException("ChatGPT 的回复过长。")
          return text
        }
      }
    }
    throw IOException("连接在 ChatGPT 回复完成前中断，请重试。")
  }

  private fun outputText(items: JSONArray): String = buildString {
    for (index in 0 until items.length()) {
      val item = items.getJSONObject(index)
      if (item.optString("type") != "message" || item.optString("role") != "assistant") continue
      val parts = item.getJSONArray("content")
      for (partIndex in 0 until parts.length()) {
        val part = parts.getJSONObject(partIndex)
        when (part.optString("type")) {
          "output_text" -> append(part.getString("text"))
          "refusal" -> throw IOException("ChatGPT 无法完成这项请求。")
        }
      }
    }
  }

  private companion object {
    const val MAX_CATALOG_BYTES = 12L * 1024 * 1024
    const val MAX_EVENT_BYTES = 4L * 1024 * 1024
    const val MAX_TEXT_LENGTH = 256 * 1024
  }
}
