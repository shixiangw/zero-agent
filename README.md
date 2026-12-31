# Zero Agent

每次只把你当前输入的文字和图片发给模型。客户端不添加系统提示词、历史消息或工具定义。发送前可点「请求预览」核对 JSON，发送后可点「查看本次请求」复核。

[下载单文件 HTML](https://github.com/shixiangw/zero-agent/releases/latest/download/zero-agent.html) · [下载 macOS 版](https://github.com/shixiangw/zero-agent/releases/latest/download/Zero-Agent-macOS-arm64.zip) · [所有版本](https://github.com/shixiangw/zero-agent/releases)

![Zero Agent 主界面，包含图片输入、模型选择、流式开关和请求预览](docs/zero-agent.png)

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

流式输出默认开启。如果服务拒绝流式请求，可关闭输入框下方的「流式输出」。生成时可以提前写下一条草稿。停止生成后，已收到的文字仍可复制。

请求预览展示客户端构造的请求体。认证信息通过请求头发送。服务端是否额外添加指令、记录或保留数据由服务提供方决定。

## Build

仓库根目录的 [zero-agent.html](zero-agent.html) 可直接打开。构建 macOS 版需要装有 Xcode 命令行工具的 Mac。

```sh
./build.sh
```

脚本从 `macos/Info.plist` 读取版本号，在 `.tmp/release/v<版本号>/` 生成单文件 HTML、App 和 macOS ZIP，并打印两个发行文件的 SHA-256。若目标已存在，可指定新目录，例如 `./build.sh .tmp/second-build`。

两版共享 `zero-agent.html` 的界面与请求构造逻辑。打包时，脚本用 [macos/platform.js](macos/platform.js) 替换浏览器平台脚本，禁用页面直接联网，由 Swift 处理网络和钥匙串访问。

## License

[MIT](LICENSE)
