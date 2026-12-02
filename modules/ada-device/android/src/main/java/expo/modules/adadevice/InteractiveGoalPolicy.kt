package expo.modules.adadevice

import java.util.Locale

/** Interactive-mode boundaries. The app also verifies role, static label provenance and window freshness. */
internal object InteractiveGoalPolicy {
  private val protectedApps = Regex(
    "bank|financ|wallet|paytm|alipay|wechat|whatsapp|telegram|signalapp|contacts|dialer|phoneapp|messag|messenger|mms|sms|chatting|talkroom|conversation|" +
      "mail|outlook|gmail|browser|chrome|firefox|webview|parental|familylink|supervis|devicepolicy|admin|vpn|security|permission|safe.?guard|autofill|" +
      "termux|terminal|shellconsole|credential|passport|authenticat|password|passcode|keyguard|keychain|vpn|health|medic|hospital|patient|pharmacy|vault|payment|checkout|purchase|casino|gambl|betting|cryptowallet|trading"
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
  private val quotedText = Regex("""「([^「」]*)」|『([^『』]*)』|“([^“”]*)”|"([^"]*)"""")
  private val valueCharacters = Regex("""[\p{L}\p{M}\p{N}\p{Zs}.,，。!！?？、'’()（）_\-]{1,80}""")
  private val literalNumber = Regex("""\d[\s\-]*(?:\d[\s\-]*){5}""")
  private val fieldSuffix = Regex("""(?:输入框|文本框|编辑框|框|栏|字段|\s+(?:text\s+)?(?:field|box))$""",RegexOption.IGNORE_CASE)
  private val fieldSeparators = Regex("""(?:[，,。;；:：]|把|将|向|往|给|在)""")
  private val fillVerb = Regex("""(?:中|里|内|上)?\s*(?:输入|填入|填写|键入|写入|改成|改为|设为|设置为)\s*[：:]?\s*$""")
  private val englishFieldFirst = Regex("""\b(?:fill|set|change)\s+(?:the\s+)?([a-z][a-z -]{0,39}?)\s+(?:with|to)\s*$""",RegexOption.IGNORE_CASE)
  private val englishVerb = Regex("""\b(?:type|enter|input|put)\s*[：:]?\s*$""",RegexOption.IGNORE_CASE)
  private val afterChinese = Regex("""^\s*(?:到|至|于)(.{1,32}?)(?:里|中|内)?(?=[,，。;；]|$)""")
  private val followingField = Regex("""^\s*(?:into|in|to)\s+(?:the\s+)?([a-z][a-z -]{0,39}?)(?=\s+(?:and|then)\b|[.,;!?]|$)""",RegexOption.IGNORE_CASE)
  private val privateInputField = Regex("姓名|实名|用户名|手机号|电话|邮编|邮政|收货|收件|身份|学号|住址|网址|银行卡|卡号|券码|邀请码|邮箱|地址|正文消息|联系人|签名|序列号|" +
    "username|user.?name|first.?name|last.?name|full.?name|real.?name|phone|e.?mail|recipient|address|postal|zip.?code|card.?number|credit|coupon|pincode|identity|identification|login|account|secret|token|medic|command|script|terminal|message",RegexOption.IGNORE_CASE)

  data class LiteralInput(val field: String, val text: String) {
    fun matchesField(label: String): Boolean = sameInputLabel(field,label)
  }

  private fun fieldKey(value: String): String {
    val base = DeviceNavigationPolicy.normalized(value).removePrefix("请输入").removePrefix("请填写")
      .replace(Regex("""^(?:enter|type)\s+(?:the\s+)?"""), "").trim()
    return fieldSuffix.replace(base, "").trim()
  }

  fun sameInputLabel(first: String, second: String): Boolean = fieldKey(first) == fieldKey(second)

  fun safeInputLabel(value: String): Boolean = fieldKey(value).let {
    it.isNotBlank() && it.length <= 28 && caption(it) != null && !privateInputField.containsMatchIn(it)
  }

  fun safeInputId(id: String): Boolean = safeId(id) && !privateInputField.containsMatchIn(id)

  /** The editable payload is always recovered from the original approved goal, never from a model command. */
  fun literalInput(goal: String): LiteralInput? {
    if (!allowedGoal(goal)) return null
    val match = quotedText.findAll(goal).singleOrNull() ?: return null
    val value = match.groupValues.drop(1).firstOrNull { it.isNotEmpty() } ?: return null
    if (!valueCharacters.matches(value) || value != value.trim() || value.isBlank() || literalNumber.containsMatchIn(value) ||
        protectedText(value) || !DeviceNavigationPolicy.validText(value,80)) return null
    val before = goal.substring(0,match.range.first).trimEnd()
    val after = goal.substring(match.range.last + 1)
    if ((before + after).any { it in "「」『』“”\"" }) return null
    val english = englishFieldFirst.find(before)?.groupValues?.get(1) ?: if (englishVerb.containsMatchIn(before)) {
      followingField.find(after)?.groupValues?.get(1)
    } else null
    val chinese = fillVerb.find(before)?.let { verb ->
      val head = before.substring(0,verb.range.first).trimEnd()
      fieldSeparators.split(head).lastOrNull()?.trim()
    }
    val fieldAfter = if (fillVerb.containsMatchIn(before)) afterChinese.find(after)?.groupValues?.get(1) else null
    val field = (english ?: fieldAfter ?: chinese)?.let(::fieldKey) ?: return null
    return if (safeInputLabel(field)) LiteralInput(field,value) else null
  }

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
