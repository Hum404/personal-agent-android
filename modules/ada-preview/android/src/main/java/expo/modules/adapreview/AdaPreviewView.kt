package expo.modules.adapreview

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.view.View
import android.webkit.*
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

@SuppressLint("SetJavaScriptEnabled")
class AdaPreviewView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onStatus by EventDispatcher()
  private var browser: WebView? = null
  private val reader by lazy { ArticleReader() }
  @Volatile private var provider: PreviewProvider? = null
  @Volatile private var article: String? = null
  private var initial: String? = null
  private var backRequest = 0
  private var failed = false
  private var closed = false
  private var ownsCookieLease = false
  private val timeout = Runnable { fail() }

  private fun report(state: String, result: String? = null) {
    if (closed) return
    val info = mutableMapOf<String, Any>("status" to state, "canGoBack" to (browser?.canGoBack() == true))
    if (result != null) info["result"] = result
    onStatus(info)
  }

  private fun fail() {
    if (closed || failed) return
    failed = true
    removeCallbacks(timeout)
    report("error")
  }

  private fun allowedPage(url: String): Boolean =
    article?.let { allowsArticle(url, it) } ?: (provider?.allowsPage(url) == true)

  private fun blocked(url: String?, tapped: Boolean) {
    val result = if (tapped && article == null && url != null) provider?.externalResult(url) else null
    report("blocked", result)
  }

  fun show(source: Map<String, String>) {
    if (closed || initial != null) return
    val url = source["url"] ?: return fail()
    val selected = PreviewProvider.fromInitial(url) ?: return fail()
    val selectedArticle = source["article"]?.takeIf { it.isNotEmpty() }
    if (selectedArticle != null && selected.externalResult(selectedArticle) != selectedArticle) return fail()
    provider = selected
    article = selectedArticle
    initial = url
    try {
      val view = WebView(context)
      browser = view
      PreviewCookies.acquire(view)
      ownsCookieLease = true
      with(view.settings) {
        javaScriptEnabled = selectedArticle == null
        domStorageEnabled = false
        allowFileAccess = false
        allowContentAccess = false
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        cacheMode = WebSettings.LOAD_NO_CACHE
        setGeolocationEnabled(false)
        setSupportMultipleWindows(true)
        javaScriptCanOpenWindowsAutomatically = false
        mediaPlaybackRequiresUserGesture = true
        @Suppress("DEPRECATION")
        setSaveFormData(false)
        builtInZoomControls = true
        displayZoomControls = false
        useWideViewPort = true
        loadWithOverviewMode = true
      }
      if (Build.VERSION.SDK_INT >= 26) view.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
      view.setOnLongClickListener { true }
      view.setDownloadListener { _, _, _, _, _ -> report("blocked") }
      view.webViewClient = Navigation()
      view.webChromeClient = object : WebChromeClient() {
        override fun onCreateWindow(v: WebView, dialog: Boolean, gesture: Boolean, result: android.os.Message): Boolean {
          blocked(v.hitTestResult.extra, gesture)
          return false
        }
        override fun onShowFileChooser(v: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
          callback.onReceiveValue(null)
          report("blocked")
          return true
        }
        override fun onPermissionRequest(request: PermissionRequest) = request.deny()
        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) =
          callback.invoke(origin, false, false)
        override fun onJsAlert(v: WebView, url: String, message: String, result: JsResult) =
          true.also { result.cancel() }
        override fun onJsConfirm(v: WebView, url: String, message: String, result: JsResult) =
          true.also { result.cancel() }
        override fun onJsPrompt(v: WebView, url: String, message: String, defaultValue: String?, result: JsPromptResult) =
          true.also { result.cancel() }
      }
      addView(view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
      view.loadUrl(selectedArticle ?: url)
    } catch (_: RuntimeException) {
      post { fail() }
    }
  }

  private inner class Navigation : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      val url = request.url.toString()
      val allowed = request.method == "GET" && allowedPage(url)
      if (!allowed && request.isForMainFrame) blocked(url, request.hasGesture())
      return !allowed
    }
    @Deprecated("Legacy WebView navigation")
    override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean {
      if (allowedPage(url)) return false
      blocked(url, false)
      return true
    }
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
      val url = request.url.toString()
      if (request.method != "GET") return ArticleReader.unavailable()
      article?.let { pin ->
        return if (allowsArticle(url, pin)) reader.read(url, pin, request.isForMainFrame) else ArticleReader.unavailable()
      }
      val ok = if (request.isForMainFrame) allowedPage(url) else provider?.allowsResource(url) == true
      return if (ok) null else ArticleReader.unavailable()
    }
    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
      removeCallbacks(timeout)
      failed = false
      if (!allowedPage(url)) {
        view.stopLoading()
        fail()
        return
      }
      report("loading")
      postDelayed(timeout, 25000)
    }
    override fun onPageFinished(view: WebView, url: String) {
      if (view.url != url || failed || !allowedPage(url)) return
      removeCallbacks(timeout)
      report("ready")
    }
    override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
      report("history")
    }
    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
      if (request.isForMainFrame) fail()
    }
    override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
      if (request.isForMainFrame) fail()
    }
    override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
      handler.cancel()
      if (error.url == view.url) fail()
    }
    override fun onReceivedHttpAuthRequest(view: WebView, handler: HttpAuthHandler, host: String, realm: String) {
      handler.cancel()
    }
    override fun onReceivedClientCertRequest(view: WebView, request: ClientCertRequest) = request.cancel()
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
      removeView(view)
      view.destroy()
      browser = null
      fail()
      return true
    }
  }

  fun goBack(value: Int) {
    if (value == backRequest) return
    backRequest = value
    browser?.takeIf { it.canGoBack() }?.goBack()
  }

  fun dispose() {
    closed = true
    removeCallbacks(timeout)
    if (article != null) reader.close()
    browser?.let {
      it.stopLoading()
      removeView(it)
      it.destroy()
    }
    browser = null
    if (ownsCookieLease) PreviewCookies.release()
    ownsCookieLease = false
  }
}

// Android's first-party cookie setting is process-wide. Restore the pre-preview value
// only when the last preview closes; never delete another component's saved cookies.
private object PreviewCookies {
  private var users = 0
  private var previous = true
  fun acquire(view: WebView) {
    val cookies = CookieManager.getInstance()
    cookies.setAcceptThirdPartyCookies(view, false)
    if (users == 0) {
      previous = cookies.acceptCookie()
      cookies.setAcceptCookie(false)
    }
    users++
  }
  fun release() {
    if (--users == 0) CookieManager.getInstance().setAcceptCookie(previous)
  }
}
