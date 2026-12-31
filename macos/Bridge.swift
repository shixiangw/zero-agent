import AppKit
import WebKit

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

// AsyncBytes.lines 会跳过空行。SSE 以空行分隔事件，按字节切行也能保留跨包的 UTF-8 字符。
private struct EventReader {
    private var line = [UInt8]()
    private var afterCR = false
    private var name = ""
    private var data = [String]()
    private(set) var isStream = false

    mutating func push(_ byte: UInt8) -> (String, String)? {
        defer { afterCR = byte == 13 }
        if byte == 10 && afterCR { return nil }
        if byte != 10 && byte != 13 {
            line.append(byte)
            return nil
        }
        if line.isEmpty {
            defer { name = ""; data.removeAll(keepingCapacity: true) }
            guard !data.isEmpty else { return nil }
            return (name, data.joined(separator: "\n"))
        }
        defer { line.removeAll(keepingCapacity: true) }
        let field = String(decoding: line, as: UTF8.self).trimmingPrefix("\u{feff}")
        if field.hasPrefix("data:") {
            isStream = true
            data.append(String(field.dropFirst(5).trimmingPrefix(" ")))
        } else if field.hasPrefix("event:") {
            name = String(field.dropFirst(6).trimmingPrefix(" "))
        }
        return nil
    }

    // 有些服务在最后一个事件后直接关闭连接，省略末尾空行。
    mutating func finish() -> (String, String)? {
        if !line.isEmpty { _ = push(13) }
        return push(13)
    }
}

@MainActor
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    static let page = Bundle.main.url(forResource: "index", withExtension: "html")!
    private let profiles = Profiles()
    private var tasks = [String: Task<Void, Never>]()
    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 300
        config.timeoutIntervalForResource = 600
        return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }()

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let web = message.webView, web.url == Self.page,
              let params = message.body as? Fields, let action = params["action"] as? String else {
            return reply(nil, "页面无权使用此操作。")
        }
        let id = params["id"] as? String ?? ""
        let config = params["config"] as? Fields ?? [:]
        do {
            switch action {
            case "load":
                var state = profiles.state
                state["stream"] = !UserDefaults.standard.bool(forKey: "disableStreaming")
                return reply(state, nil)
            case "stream":
                guard let enabled = params["enabled"] as? Bool else { throw AppError("流式设置无效。") }
                UserDefaults.standard.set(!enabled, forKey: "disableStreaming")
                return reply(true, nil)
            case "save": try profiles.save(config)
            case "select": try profiles.select(id)
            case "delete": try profiles.delete(id)
            case "copy":
                guard let text = params["text"] as? String else { throw AppError("没有文本可复制。") }
                let pasteboard = NSPasteboard.general
                pasteboard.clearContents()
                guard pasteboard.setString(text, forType: .string) else { throw AppError("无法写入剪贴板。") }
                return reply(true, nil)
            case "cancel":
                tasks[id]?.cancel()
                return reply(true, nil)
            case "request":
                let request = try makeRequest(params, config: config)
                let stream = params["stream"] as? Bool == true && request.httpMethod == "POST"
                tasks[id] = Task {
                    defer { tasks[id] = nil }
                    do {
                        let (bytes, response) = try await session.bytes(for: request)
                        let transfer = bytes.task
                        defer { transfer.cancel() }
                        try Task.checkCancellation()
                        guard let http = response as? HTTPURLResponse else {
                            throw AppError("服务没有返回 HTTP 响应。")
                        }
                        if (300...399).contains(http.statusCode) {
                            throw AppError("为避免发送密钥到其他地址，已停止重定向，请填写最终接口地址。")
                        }
                        let ok = (200...299).contains(http.statusCode)
                        let body = try await withTaskCancellationHandler {
                            try await Self.read(bytes, stream: stream && ok) { event, data in
                                let failed = event == "error" || data.contains("\"error\"")
                                let payload = failed ? Self.redact(data, request: request) : data
                                return try await self.deliver(event, payload, id: id, to: web)
                            }
                        } onCancel: { transfer.cancel() }
                        try Task.checkCancellation()
                        guard let text = body else {
                            return reply(["status":http.statusCode, "streamed":true], nil)
                        }
                        reply(["status":http.statusCode, "text":ok ? text : Self.redact(text, request: request)], nil)
                    } catch let error as URLError {
                        let reason: String
                        switch error.code {
                        case .cancelled: reason = "已停止请求。"
                        case .timedOut: reason = "连接超时，请检查模型服务。"
                        case .cannotFindHost, .cannotConnectToHost: reason = "无法连接模型服务，请检查地址、端口和网络。"
                        default: reason = error.localizedDescription
                        }
                        reply(nil, reason)
                    } catch { reply(nil, error.localizedDescription) }
                }
                return
            default: throw AppError("未知操作。")
            }
            reply(profiles.state, nil)
        } catch { reply(nil, error.localizedDescription) }
    }

    nonisolated private static func redact(_ text: String, request: URLRequest) -> String {
        for name in ["Authorization", "x-api-key", "x-goog-api-key"] {
            if let header = request.value(forHTTPHeaderField: name) {
                let key = name == "Authorization" ? String(header.dropFirst(7)) : header
                if !key.isEmpty { return text.replacingOccurrences(of: key, with: "***") }
            }
        }
        return text
    }

    // 兼容忽略 stream 参数、仍然返回普通 JSON 的服务，不自动重复提交。
    nonisolated private static func read(_ bytes: URLSession.AsyncBytes, stream: Bool,
                                         deliver: @Sendable (String, String) async throws -> Bool) async throws -> String? {
        var reader = EventReader(), raw = Data()
        for try await byte in bytes {
            if !reader.isStream { raw.append(byte) }
            if stream, let (event, data) = reader.push(byte) {
                try Task.checkCancellation()
                if try await deliver(event, data) { return nil }
            }
        }
        if stream, let (event, data) = reader.finish() {
            _ = try await deliver(event, data)
        }
        return reader.isStream ? nil : String(decoding: raw, as: UTF8.self)
    }

    private func deliver(_ event: String, _ data: String, id: String, to web: WKWebView) async throws -> Bool {
        try Task.checkCancellation()
        guard web.url == Self.page else { throw CancellationError() }
        return try await withCheckedThrowingContinuation { next in
            web.callAsyncJavaScript("return window.receiveEvent(id, eventName, payload)",
                                    arguments: ["id":id, "eventName":event, "payload":data], in: nil, in: .page) { result in
                switch result {
                case .success(let value): next.resume(returning: value as? Bool == true)
                case .failure: next.resume(throwing: AppError("无法显示流式回复。"))
                }
            }
        }
    }

    // 只接受模型目录和推理端点。请求体由预览与发送共用，原样写入，认证独立处理。
    private func makeRequest(_ params: Fields, config: Fields) throws -> URLRequest {
        guard let raw = params["url"] as? String, let url = URL(string: raw),
              let kind = config["protocol"] as? String else { throw AppError("接口地址无效。") }
        let body = params["body"] as? String
        let allowed = ["/chat/completions", "/responses", "/messages", ":generateContent", ":streamGenerateContent"]
        guard body == nil ? url.path.hasSuffix("/models") : allowed.contains(where: url.path.hasSuffix) else {
            throw AppError("请核对模型接口地址。")
        }
        let key = try profiles.credential(config, for: url)
        guard key.rangeOfCharacter(from: .controlCharacters) == nil else { throw AppError("密钥中含有无效字符。") }
        var request = URLRequest(url: url)
        request.httpMethod = body == nil ? "GET" : "POST"
        if let body {
            request.httpBody = Data(body.utf8)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if params["stream"] as? Bool == true {
                request.setValue("text/event-stream, application/json", forHTTPHeaderField: "Accept")
            }
        }
        if kind == "anthropic" { request.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version") }
        if !key.isEmpty {
            switch kind {
            case "anthropic": request.setValue(key, forHTTPHeaderField: "x-api-key")
            case "gemini": request.setValue(key, forHTTPHeaderField: "x-goog-api-key")
            default: request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
            }
        }
        return request
    }
}
