package expo.modules.adachatgpt

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext

class AdaChatGptModule : Module() {
  private val authDelegate = lazy {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    ChatGptAuth(context.applicationContext)
  }
  private val auth by authDelegate
  private val api = ChatGptApi()

  private val pending = ConcurrentHashMap<String, AtomicBoolean>()
  private val generation = AtomicLong()
  private val loginGeneration = AtomicLong()
  private val accountChanges = AtomicInteger()
  private val closed = AtomicBoolean()

  override fun definition() = ModuleDefinition {
    Name("AdaChatGpt")

    AsyncFunction("getConnected") Coroutine { ->
      withContext(Dispatchers.IO) { auth.connected() }
    }

    AsyncFunction("getAccounts") Coroutine { ->
      withContext(Dispatchers.IO) { auth.accounts() }
    }

    AsyncFunction("getActiveAccountId") Coroutine { ->
      withContext(Dispatchers.IO) { auth.activeAccountId() }
    }

    AsyncFunction("signIn") Coroutine { accountId: String? ->
      val login = loginGeneration.get()
      changeAccount {
        auth.signIn(accountId) { address -> launchBrowser(address, login) }
      }
    }

    AsyncFunction("signOut") Coroutine { ->
      stopLogin()
      changeAccount { auth.signOut() }
    }

    AsyncFunction("cancelLogin") {
      stopLogin()
    }

    AsyncFunction("listModels") Coroutine { ->
      val session = currentSession()
      withContext(Dispatchers.IO) {
        val token = auth.access()
        val models = api.listModels(token) { session != generation.get() }
        check(session == generation.get()) { "请求已取消。" }
        models
      }
    }

    AsyncFunction("reply") Coroutine {
        model: String, instructions: String, messages: List<Map<String, String>>,
        requestId: String, expectedAccountId: String ->
      require(requestId.isNotBlank()) { "请求标识不能为空。" }
      require(expectedAccountId.isNotBlank()) { "请先选择已登录的 ChatGPT 账户。" }
      val session = currentSession()
      val cancelled = AtomicBoolean()
      check(pending.putIfAbsent(requestId, cancelled) == null) { "这条请求正在进行中。" }
      try {
        withContext(Dispatchers.IO) {
          val token = auth.access(expectedAccountId)
          val result = api.reply(token, model, instructions, messages, requestId) {
            cancelled.get() || session != generation.get()
          }
          check(!cancelled.get() && session == generation.get()) { "请求已取消。" }
          result
        }
      } finally {
        pending.remove(requestId, cancelled)
      }
    }

    AsyncFunction("cancel") { requestId: String ->
      pending[requestId]?.set(true)
      api.cancel(requestId)
    }

    OnDestroy {
      closed.set(true)
      stopLogin()
      invalidateRequests()
    }
  }

  private fun stopLogin() {
    loginGeneration.incrementAndGet()
    if (authDelegate.isInitialized()) auth.cancelLogin()
  }

  private fun currentSession(): Long {
    val session = generation.get()
    check(!closed.get() && accountChanges.get() == 0) { "账户正在切换，请稍后重试。" }
    return session
  }

  private fun invalidateRequests() {
    generation.incrementAndGet()
    api.cancelAll()
  }

  private suspend fun <T> changeAccount(change: () -> T): T {
    check(!closed.get()) { "账户窗口已关闭。" }
    accountChanges.incrementAndGet()
    try {
      invalidateRequests()
      return withContext(Dispatchers.IO) { change() }
    } finally {
      accountChanges.decrementAndGet()
    }
  }

  private fun launchBrowser(address: String, login: Long) {
    val uri = Uri.parse(address)
    require(uri.scheme == "https" && uri.host == "auth.openai.com" &&
      uri.userInfo == null && (uri.port == -1 || uri.port == 443) &&
      uri.path == "/api/accounts/authorize") { "登录地址无效。" }

    // The blocking OAuth operation runs on an IO worker. Complete the launch on the UI thread
    // before it waits for the loopback redirect so a missing browser fails immediately.
    runBlocking(Dispatchers.Main.immediate) {
      check(!closed.get() && login == loginGeneration.get()) { "登录已取消。" }
      val activity = appContext.currentActivity?.takeUnless { it.isFinishing || it.isDestroyed }
      val context = activity ?: appContext.reactContext?.applicationContext
        ?: throw Exceptions.ReactContextLost()
      val intent = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
      if (context !is Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(intent)
      } catch (_: ActivityNotFoundException) {
        throw IllegalStateException("找不到可处理登录的浏览器。")
      }
    }
  }
}
