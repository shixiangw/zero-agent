# Zero Agent

默认只发送你当前输入的文字和图片。需要追问时，打开「带上历史」。客户端始终不添加系统提示词或工具定义。发送前可点「请求预览」核对 JSON，发送后可点「查看本次请求」复核。

[下载单文件 HTML](https://github.com/shixiangw/zero-agent/releases/latest/download/zero-agent.html) · [下载 macOS 版](https://github.com/shixiangw/zero-agent/releases/latest/download/Zero-Agent-macOS-arm64.zip) · [所有版本](https://github.com/shixiangw/zero-agent/releases)

![Zero Agent 主界面，输入框下方可选择历史、切换流式输出、预览请求和查看预计输入量](docs/zero-agent.png)

## Choose a build

| 版本 | 运行方式 | 网络和密钥 |
| --- | --- | --- |
| 单文件 HTML | 用现代浏览器打开 `zero-agent.html`，无需安装 | 浏览器直接请求模型接口，受跨域策略限制。密钥只在当前页面内存中保留，刷新后需重新填写 |
| macOS | Apple Silicon，macOS 14 或更高版本。解压后将 `Zero Agent.app` 拖到「应用程序」 | 通过 URLSession 请求模型接口，适合未开放浏览器跨域访问的服务。密钥保存在本机钥匙串 |

macOS 发行包使用本机临时签名，尚未经过 Apple 公证。首次打开时系统可能提示无法验证开发者。两个版本都需要你自己的模型服务。

## Quick start

1. 打开「模型设置」，选择 OpenAI 兼容 Chat Completions、OpenAI Responses、Anthropic Messages 或 Gemini。
2. 填写包含版本号的 Base URL 和服务要求的 API Key。例如，OpenAI 兼容服务可使用 `https://api.example.com/v1`。HTTP 地址也可用，请仅在可信网络中使用明文连接。
3. 点「探测模型」并选择模型。服务未提供模型列表时，可手动填写模型 ID，再点「保存并使用」。
4. 输入提示词，按需添加 PNG、JPEG 或 WebP 图片。按 Enter 发送，Shift + Enter 换行。

## Thinking and streaming

模型旁的「思考深度」默认沿用服务设置，不额外发送思考参数。可选项按协议和模型 ID 显示。支持分档的模型可选低、中、高。[MiniCPM-o 5.5 的模板](https://huggingface.co/openbmb/MiniCPM-o-5_5/blob/main/chat_template.jinja#L275)提供开关，对应默认、开启和关闭。兼容服务可能忽略或拒绝某些参数。遇到报错时，可改回默认再发送。

「流式输出」默认开启，同时控制思考区和正文。服务返回思考内容或摘要时，正文上方会出现可折叠的思考区。服务只返回正文时，界面只显示正文。「复制回复」只复制正文。

生成时可以提前写下一条草稿。停止生成后，已收到的正文仍可复制。请求失败时，若没有新草稿，输入框会恢复这次的图文。

## Task history

「带上历史」默认关闭。开启后，点击旁边的轮数，选择下一条消息要带上哪些问答。

- **全部历史**是初始选项。当前任务内所有成功问答都会随下一条消息发送，包括关闭期间的记录和原图。后续问答自动加入。
- **手动选择**只发送勾选的轮次。每轮包含你的文字、原图和回复正文。勾选顺序不影响发送顺序。点「应用」保存选择。即使逐条勾满，新问答仍需另选。要恢复自动加入，请切回「全部历史」再点「应用」。

关闭开关会暂停发送历史，保留选择。切换模型、保存或删除配置后，历史开关自动关闭，思考深度恢复默认。重新开启前，请留意选中的问答将发给哪个服务。

思考内容、失败、中止或被截断的回复不会加入历史。历史只保存在当前任务的内存中，点「新任务」、刷新页面或退出应用即可清空。

## Token usage

输入框下方的「预计输入」随草稿和历史选择实时更新。它在本机粗略估算要发送的文字，图片按张数单列，不计入估值。模型分词方式和服务端模板都会影响实际用量。估算无需联网。

回复下方的「本次用量」取自服务为这次请求返回的统计。服务未提供的数字会省略。如果收到了回复，服务却把输入和输出都报为 0，界面会保留原值，并提示实际用量未知。部分兼容服务只在关闭流式输出后返回统计。点「查看本次请求」可以核对发送时的预估值。

请求预览展示客户端构造的请求体。预览中会缩短图片编码，复制完整 JSON 时包含原图。认证信息通过请求头发送。服务端是否额外添加指令、记录或保留数据由服务提供方决定。

## Build

仓库根目录的 [zero-agent.html](zero-agent.html) 可直接打开。构建 macOS 版需要装有 Xcode 命令行工具的 Mac。

```sh
./build.sh
```

脚本从 `macos/Info.plist` 读取版本号，在 `.tmp/release/v<版本号>/` 生成单文件 HTML、App 和 macOS ZIP，并打印两个发行文件的 SHA-256。若目标已存在，可指定新目录，例如 `./build.sh .tmp/second-build`。

两版共享 `zero-agent.html` 的界面与请求构造逻辑。打包时，脚本用 [macos/platform.js](macos/platform.js) 替换浏览器平台脚本，禁用页面直接联网，由 Swift 处理网络和钥匙串访问。

## Tests

浏览器回归使用本地模拟服务，需 Node.js 20 或更高版本，以及开启调试端口 9333 的测试用 Chrome。测试会新建并关闭自己的标签页，无需模型密钥。

```sh
npm install --prefix .tmp/tools --ignore-scripts --no-save playwright-core@1.66.1
NODE_PATH="$PWD/.tmp/tools/node_modules" node tests/thinking-history.cjs
```

## License

[MIT](LICENSE)
