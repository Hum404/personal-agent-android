# Ada 1.3

用中文描述你想让手机做什么。应用会显示准备打开的页面、搜索词、电话号码或日程时间，点「确认打开」后交给 Android 处理。

## 开始使用

打开 Ada，点「打开 Wi-Fi 设置」或在底部输入具体指令。首页的四个快捷按钮会直接发起一条指令。在回复卡片上检查目标和参数，点「确认打开」交给安卓处理，也可以点「取消」。

左上角菜单提供「新对话」和「对话记录」。你可以继续以前的对话或删除选中的记录。已安装 1.0、1.1 或 1.2 版的用户可以直接覆盖安装 Ada 1.3 APK，沿用之前保存的对话和模型配置。

| 想做的事 | 示例 | 确认后的效果 |
| --- | --- | --- |
| 打开设置 | 打开蓝牙设置 | 跳转到安卓设置，由你调整开关 |
| 查找地点 | 查找附近的咖啡馆 | 把关键词交给设备上的地图应用 |
| 准备日程 | 明天下午三点提醒我参加读书会 | 打开带有标题和时间的系统日历草稿，由你保存 |
| 搜索网页 | 搜索今天的科技新闻 | 在浏览器中打开必应搜索结果 |
| 准备拨号 | 拨打 01012345678 | 把号码填入拨号盘，由你拨出 |

本地模式支持这些常用指令。日程默认一小时，可在日历编辑页调整。地图、日历和拨号需要设备上装有能处理对应操作的应用。当前版本的手机操作通过 Android 的标准接口完成，支持范围见上表。

## 使用 ChatGPT 订阅（Android）

1. 在「模型设置」选择 ChatGPT 订阅，在系统浏览器登录自己的 ChatGPT 账号，选择工作区并授权 Ada 使用套餐额度。资格、可用模型和用量限制由 OpenAI 确定。
2. 回到 Ada，选中授权账号返回的模型并启用。输入框旁会显示「ChatGPT 订阅」及模型名。手机操作仍需在 Ada 的确认卡上确认。
3. 可以在设置页切换账号、退出或管理用量。请求失败或额度用完时，Ada 显示错误，切换至另一个服务需要你主动选择。

登录凭据由手机上的 Android Keystore 加密保护。订阅请求从手机直接发往 OpenAI 的 Responses API，每次包含当前对话最近最多 24 条消息及手机操作状态；Ada 使用 `store: false`。登录在安卓安装包中可用。[OpenAI 开源应用订阅接入说明](https://developers.openai.com/siwc/token-sharing-open-source)

## 使用 API 密钥

1. 点首页右上角进入「模型设置」，选择 Claude API、OpenAI、DeepSeek、OpenRouter 中的一项，或手动填写兼容 OpenAI Chat Completions 的 HTTPS 服务地址。
2. 填入自己的 API 密钥，点「获取模型」。支持公开列出模型的服务可以先不填密钥。Ada 优先请求该服务的 `GET /models`，保留服务商返回的模型 ID、顺序和大小写，合并重复项。
3. 搜索并选择模型，也可以手动填写模型 ID。保存后，首页会显示所选模型。对话请求使用当前服务地址、模型 ID 和 API 密钥。

**Claude 官方 API** 使用 Anthropic Console 组织的 API 密钥。选择「Claude API」后，Ada 从 Anthropic 的模型接口读取模型 ID，并将对话发送到官方 Messages API。符合条件的组织已领取的订阅附带 API 额度按 Anthropic 账单规则抵扣，额度用尽后的支出取决于组织的账单设置。Claude.ai 个人聊天额度与 API 额度分别计算。[Anthropic 订阅附带 API 额度说明](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers)

如果已识别的服务商没有返回可用列表，Ada 会尝试从 models.dev 获取该服务商的公开目录。界面会标出目录来源和服务商的错误信息。公共目录中的名称不能证明你的账号有调用权限。自定义代理可直接返回自己的列表，也可手填模型 ID。API 密钥只用于你配置的服务商，公共目录请求不携带密钥和对话。模型列表获取逻辑参考了 [Aether 的模型目录客户端](https://github.com/Zhou-Shilin/Aether/blob/fec4a7395ed0febef993d077314e98cb697d0489/app/src/main/java/com/zhousl/aether/data/ProviderModelCatalogClient.kt#L55-L71)。

连接后，请求从设备直达你配置的服务商，包含当前对话最近最多 24 条消息、提议的操作及其状态、设备当前时间。请求失败时会在对话中提示原因。可选择「移除配置并切换至本地」来删除配置。

对话保存在本机。Android 通过 Expo SecureStore 保存模型配置和密钥。网页预览仅在当前页面内存中保存模型配置，刷新后恢复本地模式。网页支持打开地图与搜索结果，系统设置、拨号和日历需要在安卓端使用。

## 从源码运行

使用 Node.js 22.18 或更高版本。Android 本机构建还需 JDK 17、Android SDK 36、对应的 NDK 和一台设备或模拟器。

```bash
npm ci
npm run android
```

开发时也可用 `npm run web` 预览界面。检查类型和指令解析用例可执行以下命令。

```bash
npm run typecheck
node --test tests/*.test.mjs
```

## 构建 APK

在已配置 Android 工具链的电脑中执行以下命令。首次预构建会生成 Android 原生工程。

```bash
npx expo prebuild --platform android
cd android
./gradlew :app:assembleRelease
```

APK 默认位于 `android/app/build/outputs/apk/release/app-release.apk`。本地预构建模板使用开发签名。向应用商店发布时需配置自己的发布签名。`eas.json` 也提供了输出 APK 的 `preview` 构建配置。

## 项目结构

- `App.tsx` 负责导航、会话状态和操作确认。
- `src/engine.ts` 负责本地指令、大模型请求和操作参数校验。
- `src/modelDiscovery.ts` 和 `src/publicModelCatalog.ts` 负责服务商模型发现及公共目录回退。
- `modules/ada-chatgpt/` 负责安卓订阅授权、安全存储、模型查询和 Responses 请求。
- `src/actions.ts` 负责 Android 系统跳转。
- `src/storage.ts` 负责会话和密钥存储。
- `src/Workbench.tsx`、`src/SecondaryScreens.tsx` 和 `src/theme.tsx` 提供首页、对话、历史、模型设置和共享的 Material 主题。

应用使用 Expo、React Native、React Native Paper 与 React Navigation，图标通过 Expo Vector Icons 加载 Google Material Icons。
