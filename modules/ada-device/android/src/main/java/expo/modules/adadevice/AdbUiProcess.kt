package expo.modules.adadevice

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** Fixed local Android UI tools. No shell parser, client-supplied paths or command strings. */
internal class AdbUiProcess : AdbUiCommands {
  companion object {
    private val timer = ScheduledThreadPoolExecutor(1) { task -> Thread(task, "AdaAdbDeadline").apply { isDaemon = true } }
      .apply { removeOnCancelPolicy = true }
  }

  private var closed = false
  private var running: Process? = null

  @Synchronized fun close() {
    closed = true
    running?.destroy()
  }

  private fun run(args: List<String>, maxBytes: Int, timeoutSeconds: Long): String {
    val process = synchronized(this) {
      check(!closed && running == null) { "ADB 操作已停止。" }
      ProcessBuilder(args).redirectErrorStream(true).start().also { running = it }
    }
    val timedOut = AtomicBoolean(false)
    val deadline = timer.schedule({
      timedOut.set(true)
      process.destroy()
    }, timeoutSeconds, TimeUnit.SECONDS)
    try {
      process.outputStream.close()
      val buffer = ByteArray(8192)
      val bytes = ByteArrayOutputStream()
      process.inputStream.use { stream ->
        while (true) {
          val n = stream.read(buffer)
          if (n < 0) break
          check(bytes.size() + n <= maxBytes) { "当前界面数据过大，无法核对。" }
          bytes.write(buffer, 0, n)
        }
      }
      val status = process.waitFor()
      if (timedOut.get()) throw timeoutFailure(args.first())
      if (status != 0) throw AdbScreenFailure("Android 界面工具退出，状态码为 ${status}。")
      return bytes.toString("UTF-8")
    } catch (e: IOException) {
      // Some Android runtimes close stdout when the watchdog terminates a slow tool.
      if (timedOut.get()) throw timeoutFailure(args.first())
      throw e
    } finally {
      deadline.cancel(false)
      process.destroy()
      synchronized(this) { if (running === process) running = null }
    }
  }

  private fun timeoutFailure(executable: String): AdbScreenFailure = when (executable) {
    "/system/bin/uiautomator" -> AdbHierarchyNotReady("ADB 读取界面控件超时，请稍后重试。")
    "/system/bin/dumpsys" -> AdbScreenFailure("ADB 读取前台窗口超时，请稍后重试。")
    else -> AdbScreenFailure("ADB 发送操作超时，未能核实执行结果。")
  }

  override fun window(): String = run(listOf("/system/bin/dumpsys", "window"), 2 * 1024 * 1024, 5)
  override fun hierarchy(): String = run(listOf("/system/bin/uiautomator", "dump", "/proc/self/fd/1"), 1024 * 1024, 15)
  override fun tap(x: Int, y: Int): Boolean {
    if (x !in 0..32767 || y !in 0..32767) return false
    run(listOf("/system/bin/input", "tap", x.toString(), y.toString()), 4096, 5)
    return true
  }
  override fun swipe(x1: Int, y1: Int, x2: Int, y2: Int): Boolean {
    if (!listOf(x1,y1,x2,y2).all { it in 0..32767 }) return false
    run(listOf("/system/bin/input", "swipe", x1.toString(), y1.toString(), x2.toString(), y2.toString(), "310"), 4096, 5)
    return true
  }
}
