package expo.modules.adadevice

import java.util.Locale

/** Interactive-mode boundaries. The app also verifies role, static label provenance and window freshness. */
internal object InteractiveGoalPolicy {
  private val protectedApps = Regex(
    "bank|financ|wallet|paytm|alipay|wechat|whatsapp|telegram|signalapp|contacts|dialer|phoneapp|messag|messenger|mms|sms|chatting|talkroom|conversation|" +
      "mail|outlook|gmail|browser|chrome|firefox|webview|parental|familylink|supervis|devicepolicy|admin|vpn|security|permission|safe.?guard|autofill|" +
      "credential|passport|authenticat|password|passcode|keyguard|keychain|vpn|health|medic|hospital|patient|pharmacy|vault|payment|checkout|purchase|casino|gambl|betting|cryptowallet|trading"
  )
  private val privateData = Regex(
    "账号|帐户|账户|网银|贷款|资产|投资|钱包|余额|交易|密码|隐私|地址|认证|验证码|证件|口令|秘钥|拨号|通讯录|联系人|通话|短信|邮件|收件|聊天|私信|相机|录音|位置共享|病历|医疗|药物|药方|家庭监管|家长|附件|私密|通知|收件箱|" +
      """\b(accounts?|privacy|private|balance|wallet|bank|cards?|address|inbox|outbox|contacts?|phone|e-?mail|messages?|chat|camera|microphone|notification|patient|medical|health|parental|children|supervision|secure|insurance|billing|order)\b"""
  )
  private val highImpact = Regex(
    "提交|上传|下载|分享|转发|订购|申请|保存|同步|拍照|录制|购买|播放|投票|关注|拉黑|举报|退订|投注|执行|脚本|终端|删除|移除|丢弃|永久|清除|重置|充值|呼叫|拨打|解锁|提醒|闹钟|发送|同意|授权|允许|禁用|联网|备份|恢复|退款|撤销订单|邀请|签署|签名|打卡|接单|配送|点餐|加购|购物|签到|停机|" +
      """\b(send|post|publish|upload|download|share|checkout|order|subscribe|save|sync|buy|bid|bet|trade|purchase|pay|record|capture|broadcast|stream|play|vote|follow|block|report|uninstall|install|delete|discard|erase|reset|factory|clear|remove|unlock|call|dial|disable|enable|connect|pair|backup|restore|invite|book|cancel|confirm|grant|allow|sign|execute|command|script|shell|terminal|root|submit|donate|reserve|add to cart|cart)\b"""
  )
  private val resourceDanger = Regex("allow|positive|accept|send|submit|purchase|payment|delete|erase|remove|checkout|subscribe|install|uninstall|upload|grant|permission|record|capture|camera|secret|credential|password|creditcard|recipient|contact|unlock|admin|safety|secure|parental|factory|backup|restore|destructive")
  private val controlText = Regex("""[\p{L}][\p{L}\p{M}0-9 ]{0,27}""")
  private val numeric = Regex("""[-−]?(?:\d{1,9}(?:[.,]\d{1,8})?|[.,]\d{1,8})""")
  private val numbersInName = Regex("""\d{3,}""")
  private val operators = mapOf(
    "add" to "+", "plus" to "+", "加" to "+", "加号" to "+", "+" to "+",
    "minus" to "−", "subtract" to "−", "减" to "−", "减号" to "−", "-" to "−", "−" to "−",
    "multiply" to "×", "times" to "×", "乘" to "×", "乘号" to "×", "*" to "×", "×" to "×",
    "divide" to "÷", "除" to "÷", "除号" to "÷", "/" to "÷", "÷" to "÷",
    "equals" to "=", "equal" to "=", "等于" to "=", "等号" to "=", "=" to "=",
    "point" to ".", "decimal point" to ".", "小数点" to ".", "." to ".",
    "clear" to "清除", "all clear" to "清除", "ac" to "清除", "clr" to "清除", "清除" to "清除",
    "delete" to "退格", "backspace" to "退格", "del" to "退格", "退格" to "退格"
  )
  fun protectedApp(name: String): Boolean = protectedApps.containsMatchIn(name.lowercase(Locale.ROOT))
  fun protectedText(value: CharSequence?): Boolean {
    val name = DeviceNavigationPolicy.normalized(value)
    return privateData.containsMatchIn(name) || DeviceNavigationPolicy.restrictedLabel(name)
  }
  fun allowedGoal(goal: String): Boolean = DeviceNavigationPolicy.validText(goal, 180) &&
    !protectedText(goal) && !highImpact.containsMatchIn(DeviceNavigationPolicy.normalized(goal))
  fun caption(value: CharSequence?): String? {
    val text = value?.toString()?.trim() ?: return null
    if (!DeviceNavigationPolicy.validText(text, 28) || !controlText.matches(text) || numbersInName.containsMatchIn(text) ||
      text.split(' ').size > 4 || protectedText(text) || highImpact.containsMatchIn(DeviceNavigationPolicy.normalized(text)) ||
      DeviceNavigationPolicy.genericCommit(text)) return null
    return text
  }
  fun safeId(id: String): Boolean = !resourceDanger.containsMatchIn(id.lowercase(Locale.ROOT)) &&
    !DeviceNavigationPolicy.sensitiveField(id)
  // Some Android Switch versions append the state to AccessibilityNodeInfo.text.
  // Strip only the OS state that independently agrees with isChecked. Callers must still
  // certify the resulting label against a static resource or a user-supplied label.
  fun switchText(text: String, checked: Boolean, systemOn: String?, systemOff: String?): String {
    val suffixes = (if (checked) listOf("on", systemOn) else listOf("off", systemOff)).filterNotNull()
    for (suffix in suffixes) {
      if (suffix.isBlank() || suffix.length > 24) continue
      val end = " " + suffix
      if (text.length > end.length && text.endsWith(end, ignoreCase = true)) return text.dropLast(end.length).trimEnd()
    }
    return text
  }

  fun mathKey(value: CharSequence?): String? {
    val s = DeviceNavigationPolicy.normalized(value)
    return if (s.length == 1 && s[0] in '0'..'9') s else operators[s]
  }
  fun numericValue(value: CharSequence?, calculator: Boolean): String? {
    val s = value?.toString()?.trim() ?: return null
    if (!numeric.matches(s)) return null
    // Only the positively identified calculator result is allowed to contain 4+ consecutive digits.
    if (!calculator && Regex("""\d{4,}""").containsMatchIn(s)) return null
    return s
  }
  fun calculatorNumberId(id: String): Boolean = id.matches(Regex("""(?:digit|number|num|key|button)_?[0-9]"""))
  fun valueId(id: String): Boolean = id.split('_').any { it in setOf("result", "output", "counter", "count", "readout", "preview", "total", "value") }
  fun presentationToggle(id: String, caption: String): Boolean {
    val name = id.lowercase(Locale.ROOT) + " " + DeviceNavigationPolicy.normalized(caption)
    return Regex("display|theme|visual|view|layout|contrast|highlight|grid|dark|bright|color|colour|font|compact|outline|palette|spotlight|animation|appearance|字体|视图|主题|显示|深色|高亮|聚光|网格|紧凑|配色|动效|色彩|外观").containsMatchIn(name)
  }
}
