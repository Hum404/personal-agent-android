package expo.modules.adadevice

import android.content.ComponentName
import android.content.Context
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.IBinder
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import rikka.shizuku.Shizuku

internal class AdbConnection(private val context: Context, private val disconnected: () -> Unit) {
  private val args = Shizuku.UserServiceArgs(ComponentName(context, AdaAdbUserService::class.java))
    .tag("ada_foreground_ui").processNameSuffix("ada_ui").version(1).daemon(false)
  private var connection: ServiceConnection? = null
  private var permissionRequest: CompletableDeferred<Unit>? = null
  @Volatile private var service: IAdaAdbUi? = null
  private val dead = Shizuku.OnBinderDeadListener { disconnected() }

  init { Shizuku.addBinderDeadListener(dead) }

  fun status(busy: Boolean = false): Map<String, Any> {
    val (state, message) = try {
      when {
        !Shizuku.pingBinder() -> {
          val installed = try {
            context.packageManager.getApplicationInfo("moe.shizuku.privileged.api",0)
            true
          } catch (_: PackageManager.NameNotFoundException) { false }
          if (installed) "offline" to "Shizuku 已安装，请使用本机的无线调试或已授权电脑的 ADB 启动服务。"
          else "missing" to "请安装并启动 Shizuku，使用本机的 Android 调试授权。"
        }
        Shizuku.isPreV11() || Shizuku.getVersion() < 13 -> "unsupported" to "需要 Shizuku 13 或更高版本。"
        Shizuku.checkSelfPermission() != PackageManager.PERMISSION_GRANTED -> "unauthorized" to "Shizuku 正在运行，请授权 Ada 使用。"
        Shizuku.getUid() != 2000 -> "unsupported" to "请使用 ADB 调试身份启动 Shizuku。"
        else -> "ready" to "已连接本机的 Shizuku（ADB）。"
      }
    } catch (_: Exception) { "offline" to "Shizuku 服务连接已断开。" }
    return mapOf("state" to state, "message" to message, "busy" to busy,
      "supportedModes" to listOf("navigate","interactive"))
  }

  suspend fun requestPermission(): Unit = withContext(Dispatchers.Main.immediate) {
    if (status()["state"] != "unauthorized") return@withContext
    permissionRequest?.let { it.await(); return@withContext }
    val pending = CompletableDeferred<Unit>()
    permissionRequest = pending
    val code = 8152
    val listener = Shizuku.OnRequestPermissionResultListener { request, _ -> if (request == code) pending.complete(Unit) }
    Shizuku.addRequestPermissionResultListener(listener)
    try {
      Shizuku.requestPermission(code)
      withTimeoutOrNull(80_000) { pending.await() }
    } finally {
      pending.complete(Unit)
      Shizuku.removeRequestPermissionResultListener(listener)
      permissionRequest = null
    }
    Unit
  }

  suspend fun connect(): IAdaAdbUi = withContext(Dispatchers.Main.immediate) {
    check(status()["state"] == "ready") { "请先在 Shizuku 中允许 Ada 使用 ADB。" }
    service?.takeIf { it.asBinder().isBinderAlive }?.let { return@withContext it }
    val pending = CompletableDeferred<IAdaAdbUi>()
    val conn = object : ServiceConnection {
      override fun onServiceConnected(name: ComponentName, binder: IBinder) {
        if (connection !== this) return
        service = IAdaAdbUi.Stub.asInterface(binder)
        pending.complete(service!!)
      }
      override fun onServiceDisconnected(name: ComponentName) {
        if (connection !== this) return
        service = null
        pending.completeExceptionally(IllegalStateException("ADB 界面服务已断开。"))
        disconnected()
      }
    }
    connection = conn
    try {
      Shizuku.bindUserService(args,conn)
      withTimeout(40_000) { pending.await() }
    } catch (err: Exception) {
      if (connection === conn) {
        connection = null
        runCatching { Shizuku.unbindUserService(args,conn,true) }
      }
      throw IllegalStateException("Shizuku 未能启动 Ada 的界面服务。",err)
    }
  }

  fun dispose() {
    Shizuku.removeBinderDeadListener(dead)
    permissionRequest?.complete(Unit)
    val conn = connection
    connection = null
    service = null
    if (conn != null) runCatching { Shizuku.unbindUserService(args,conn,true) }
  }
}
