package expo.modules.adachatgpt

import java.io.IOException
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatGptApiTest {
  private val token = "fixture-only"
  private val messages = listOf(
    mapOf("role" to "user", "content" to "打开设置"),
    mapOf("role" to "assistant", "content" to "哪个设置？"),
    mapOf("role" to "user", "content" to "蓝牙")
  )

  private fun api(
    content: String,
    type: String? = "text/event-stream",
    status: Int = 200,
    onRequest: (Request) -> Unit = {}
  ): ChatGptApi = ChatGptApi(OkHttpClient.Builder().addInterceptor { chain ->
    onRequest(chain.request())
    Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
      .code(status).message("Fixture").body(content.toResponseBody(type?.toMediaType())).build()
  }.build())

  private fun reply(client: ChatGptApi): String = client.reply(token, "listed-model", "Ada instructions", messages, "req")

  @Test fun catalogUsesOnlyVisibleOrderedSlugs() {
    val client = api("""{"models":[{"slug":"second","visibility":"list"},{"slug":"internal","visibility":"hide"},{"id":"wrong","visibility":"list"},{"slug":"first","display_name":"First Model","visibility":"list"}]}""", "application/json") {
      assertEquals("https://api.openai.com/v1/models", it.url.toString())
      assertEquals("Bearer $token", it.header("Authorization"))
      assertEquals("GET", it.method)
    }
    assertEquals(listOf("second", "first"), client.listModels(token))
  }

  @Test fun handlesMultiLineFramesAndUsesFinalOutput() {
    val stream = listOf(
      ": keepalive", "",
      "event: response.output_text.delta",
      """data: {"type":"response.output_text.delta","delta":"partial, not final"}""", "",
      """data: {"type":"response.completed","response":{"status":"completed","output":[""",
      """data: {"type":"message","role":"assistant","content":[{"type":"output_text","text":"蓝牙设置"}]}]}}""", "", ""
    ).joinToString("\r\n")
    val client = api(stream) {
      assertEquals("POST", it.method)
      assertEquals("https://api.openai.com/v1/responses", it.url.toString())
      assertEquals("Bearer $token", it.header("Authorization"))
      assertEquals("text/event-stream", it.header("Accept"))
      val buffer = Buffer()
      it.body!!.writeTo(buffer)
      val json = JSONObject(buffer.readUtf8())
      assertEquals(setOf("model", "instructions", "input", "stream", "store"), json.keys().asSequence().toSet())
      assertTrue(json.getBoolean("stream"))
      assertFalse(json.getBoolean("store"))
      assertEquals("Ada instructions", json.getString("instructions"))
      assertEquals("assistant", json.getJSONArray("input").getJSONObject(1).getString("role"))
      assertEquals("蓝牙", json.getJSONArray("input").getJSONObject(2).getString("content"))
    }
    assertEquals("蓝牙设置", reply(client))
  }

  @Test fun partialTextOrDoneMarkerCannotAuthorizeAnAction() {
    val delta = """data: {"type":"response.output_text.delta","delta":"partial action JSON"}""" + "\n\n"
    for (ending in listOf(
      "",
      "data: [DONE]\n\n",
      """data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}""" + "\n\n",
      """data: {"type":"response.incomplete"}""" + "\n\n",
      """data: {"type":"response.completed","response":{"status":"incomplete"}}""" + "\n\n",
      """data: {"type":"response.completed","response":{"status":"completed","output":[]}}""" + "\n\n"
    )) assertThrows(IOException::class.java) { reply(api(delta + ending)) }
  }

  private val completedMessage = """{"object":"response","status":"completed","error":null,"output":[{"type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":"已收到消息"}]}]}"""

  @Test fun readsCompletedResponseObjectOrEventDespiteContentType() {
    for (mime in listOf("application/json; charset=utf-8", "text/event-stream", "text/plain", null)) {
      assertEquals("已收到消息", reply(api("\uFEFF  " + completedMessage, mime)))
      val wrapped = JSONObject().put("type", "response.completed").put("response", JSONObject(completedMessage))
      assertEquals("已收到消息", reply(api(wrapped.toString(), mime)))
    }
  }

  @Test fun recognizesActualSseBeforeMisleadingHeaderWithoutReplaying() {
    val stream = "\uFEFF: keepalive\r\n\r\nid: 1\r\nevent: response.completed\r\n" +
      "data: " + JSONObject().put("type", "response.completed").put("response", JSONObject(completedMessage)) + "\r\n\r\n"
    for (mime in listOf(null, "application/json", "application/octet-stream", "text/plain")) {
      var calls = 0
      assertEquals("已收到消息", reply(api(stream, mime) { calls++ }))
      assertEquals(1, calls)
    }
  }

  @Test fun completeJsonNeedsResponsesObjectWithCompletedAssistantText() {
    val payload = JSONObject(completedMessage)
    val wrongRole = JSONObject(completedMessage).apply { getJSONArray("output").getJSONObject(0).put("role", "user") }
    val unfinishedItem = JSONObject(completedMessage).apply { getJSONArray("output").getJSONObject(0).put("status", "incomplete") }
    val refusal = JSONObject(completedMessage).apply {
      getJSONArray("output").getJSONObject(0).getJSONArray("content").getJSONObject(0).put("type", "refusal")
    }
    val objectText = JSONObject(completedMessage).apply {
      getJSONArray("output").getJSONObject(0).getJSONArray("content").getJSONObject(0).put("text", JSONObject().put("action", "dial"))
    }
    for (raw in listOf(
      """{"text":"arbitrary","action":{"type":"settings"}}""",
      JSONObject(completedMessage).put("status", "in_progress").toString(),
      JSONObject(completedMessage).put("incomplete_details", JSONObject().put("reason", "max_output_tokens")).toString(),
      JSONObject(completedMessage).put("error", JSONObject().put("code", "error")).toString(),
      JSONObject(completedMessage).put("output", org.json.JSONArray()).toString(),
      wrongRole.toString(), unfinishedItem.toString(), refusal.toString(), objectText.toString(),
      payload.toString() + " appended text"
    )) assertThrows(IOException::class.java) { reply(api(raw, "application/json")) }
  }

  @Test fun reportsSafeMimeInsteadOfGatewayPageBodyOrSensitiveParameters() {
    val bad = "<html>private gateway login details</html>"
    val mime = "text/html; charset=utf-8; token=private-header-value"
    val error = assertThrows(IOException::class.java) { reply(api(bad, mime)) }
    assertTrue(error.message.orEmpty().contains("HTTP 200，text/html"))
    assertFalse(error.message.orEmpty().contains("private"))
    val unknown = assertThrows(IOException::class.java) { reply(api("ordinary reply", null)) }
    assertTrue(unknown.message.orEmpty().contains("类型未知"))
  }

  @Test fun probingAnUnknownStreamDoesNotConsumeAnUnboundedLine() {
    val data = ":" + "a".repeat(2100) + "\n" +
      "data: " + JSONObject().put("type","response.completed").put("response", JSONObject(completedMessage)) + "\n\n"
    // A mislabeled body must identify itself within the bounded prefix; declared SSE may start with a long comment.
    assertThrows(IOException::class.java) { reply(api(data, "text/plain")) }
    assertEquals("已收到消息", reply(api(data)))
  }

  @Test fun surfacesMachineReadablePlanErrorsInJsonAndStreamEnvelopes() {
    val scope = """{"type":"error","error":{"code":"chatpass_v2_scope_not_authorized","message":"private"}}"""
    val limit = """{"type":"response.failed","response":{"status":"failed","error":{"code":"subscription_sharing_usage_limit_exceeded"}}}"""
    assertTrue(assertThrows(IOException::class.java) { reply(api(scope, "application/json")) }.message.orEmpty().contains("授权"))
    assertTrue(assertThrows(IOException::class.java) { reply(api(limit, "application/json")) }.message.orEmpty().contains("用量限制"))
  }

  @Test fun checksPlanHttpStatusWithoutPrintingCredentialsOrResponseBody() {
    val error = assertThrows(ChatGptApiException::class.java) {
      api("sensitive upstream data", "application/json", 401).listModels(token)
    }
    assertEquals(401, error.statusCode)
    assertFalse(error.message.orEmpty().contains("sensitive"))
    assertFalse(error.message.orEmpty().contains(token))
  }

  @Test fun recognizesStructuredPlanErrorsBeforeStreaming() {
    val encoded = """{"error":{"code":"subscription_sharing_unsupported_capability","param":"model"}}"""
    val error = assertThrows(ChatGptApiException::class.java) {
      reply(api(encoded, "application/json", 400))
    }
    assertEquals("subscription_sharing_unsupported_capability", error.serviceCode)
    assertEquals("model", error.parameter)
    assertTrue(error.message.orEmpty().contains("不支持"))
  }

  @Test fun cancellationDuringRefreshPreventsNetworkRequest() {
    val never = api("") { throw AssertionError("Cancelled request reached transport") }
    assertThrows(IOException::class.java) { never.reply(token, "x", "p", messages, "a") { true } }
    assertThrows(IOException::class.java) { never.listModels(token) { true } }
  }

  @Test fun cancelledCallCannotPublishCompletedOutput() {
    lateinit var client: ChatGptApi
    val text = """data: {"type":"response.output_text.delta","delta":"completed text"}""" + "\n\n" +
      """data: {"type":"response.completed","response":{"status":"completed"}}""" + "\n\n"
    client = api(text) { client.cancel("req") }
    assertThrows(IOException::class.java) { reply(client) }
    assertEquals("completed text", reply(api(text)))
  }
}
