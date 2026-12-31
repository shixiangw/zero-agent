import AppKit
import WebKit
import UniformTypeIdentifiers

@MainActor
final class App: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate {
    private(set) var window: NSWindow!
    private(set) var web: WKWebView!

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMenu()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addScriptMessageHandler(Bridge(), contentWorld: .page, name: "zero")
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.allowsLinkPreview = false
        web.allowsBackForwardNavigationGestures = false
        let frame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1100, height: 800)
        let size = NSRect(x: 0, y: 0, width: min(1000, frame.width - 32), height: min(760, frame.height - 76))
        window = NSWindow(contentRect: size, styleMask: [.titled, .resizable, .miniaturizable, .closable], backing: .buffered, defer: false)
        window.title = "Zero Agent"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor = NSColor(srgbRed: 250/255, green: 249/255, blue: 245/255, alpha: 1)
        window.appearance = NSAppearance(named: .aqua)
        window.contentMinSize = NSSize(width: 500, height: 500)
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("ZeroAgentWindow")
        web.loadFileURL(Bridge.page, allowingReadAccessTo: Bridge.page)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        let local = navigationAction.request.url == Bridge.page && navigationAction.targetFrame?.isMainFrame == true
        decisionHandler(local ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable ([URL]?) -> Void) {
        guard frame.isMainFrame, webView.url == Bridge.page else { return completionHandler(nil) }
        let picker = NSOpenPanel()
        picker.allowedContentTypes = [.png, .jpeg, .webP]
        picker.canChooseDirectories = false
        picker.allowsMultipleSelection = parameters.allowsMultipleSelection
        picker.beginSheetModal(for: window) { result in completionHandler(result == .OK ? picker.urls : nil) }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "确认")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { result in completionHandler(result == .alertFirstButtonReturn) }
    }

    private func installMenu() {
        let main = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let entry = NSMenuItem()
            let submenu = NSMenu(title: title)
            main.addItem(entry)
            entry.submenu = submenu
            return submenu
        }
        let app = menu("Zero Agent")
        app.addItem(withTitle: "关于 Zero Agent", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "模型设置…", action: #selector(settings), keyEquivalent: ",").target = self
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏 Zero Agent", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出 Zero Agent", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = menu("文件")
        file.addItem(withTitle: "新任务", action: #selector(newTask), keyEquivalent: "n").target = self
        file.addItem(withTitle: "添加图片…", action: #selector(pickImages), keyEquivalent: "o").target = self
        file.addItem(.separator())
        file.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = menu("编辑")
        edit.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        for (title, action, key) in [("剪切","cut:","x"),("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        let windows = menu("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        NSApp.windowsMenu = windows
        NSApp.mainMenu = main
    }

    private func click(_ id: String) {
        web.evaluateJavaScript("if(!document.querySelector('dialog[open]'))document.getElementById('\(id)').click()")
    }
    @objc private func settings() { click("configure") }
    @objc private func newTask() { click("start") }
    @objc private func pickImages() { click("pick") }
}
