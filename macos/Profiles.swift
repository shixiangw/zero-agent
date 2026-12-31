import Foundation

typealias Fields = [String: Any]

struct AppError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

// 配置只保存引用。密钥既不写入偏好，也不会回传到网页。
final class Profiles {
    private let defaults = UserDefaults.standard
    private var items = UserDefaults.standard.array(forKey: "providers") as? [Fields] ?? []
    private var selected = UserDefaults.standard.integer(forKey: "selected")
    private let protocols = ["openai_compatible", "responses", "anthropic", "gemini"]

    var state: Fields { ["profiles": items, "selected": selected] }

    private func persist() {
        defaults.set(items, forKey: "providers")
        defaults.set(selected, forKey: "selected")
    }

    private func index(_ id: String) throws -> Int {
        guard let i = items.firstIndex(where: { $0["id"] as? String == id }) else {
            throw AppError("找不到此配置，请重新选择模型。")
        }
        return i
    }

    func select(_ id: String) throws {
        selected = try index(id)
        persist()
    }

    func delete(_ id: String) throws {
        let i = try index(id)
        if items[i]["needsKey"] as? Bool == true { try Keychain.remove(account: id) }
        items.remove(at: i)
        if selected >= i { selected = max(0, selected - 1) }
        persist()
    }

    func save(_ draft: Fields) throws {
        guard let base = draft["base"] as? String, let url = URL(string: base),
              ["http", "https"].contains(url.scheme?.lowercased()), url.host != nil,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              let kind = draft["protocol"] as? String, protocols.contains(kind),
              let model = draft["model"] as? String, !model.isEmpty else {
            throw AppError("请检查接口地址、模型 ID 和服务协议。")
        }
        let oldID = draft["id"] as? String
        let i = try oldID.map(index) ?? items.count
        let old = i < items.count ? items[i] : [:]
        let same = old["base"] as? String == base && old["protocol"] as? String == kind
        let id = oldID ?? UUID().uuidString
        let key = draft["key"] as? String ?? ""
        let hasKey = old["needsKey"] as? Bool == true
        let keep = same && hasKey && draft["keep"] as? Bool == true
        if !key.isEmpty { try Keychain.save(key, account: id) }
        else if hasKey && !keep { try Keychain.remove(account: id) }
        let entry: Fields = ["id":id, "base":base, "protocol":kind, "model":model, "needsKey":!key.isEmpty || keep]
        if i == items.count { items.append(entry) } else { items[i] = entry }
        selected = i
        persist()
    }

    func credential(_ config: Fields, for target: URL) throws -> String {
        guard let base = config["base"] as? String, let origin = URL(string: base),
              let kind = config["protocol"] as? String, protocols.contains(kind),
              ["https", "http"].contains(target.scheme?.lowercased()),
              target.scheme?.lowercased() == origin.scheme?.lowercased(),
              target.host != nil, target.host?.lowercased() == origin.host?.lowercased(),
              target.port == origin.port || (origin.port == (target.scheme == "https" ? 443 : 80) && target.port == nil),
              target.user == nil, target.password == nil, target.fragment == nil else {
            throw AppError("请求地址与服务配置不一致。")
        }
        if let key = config["key"] as? String, !key.isEmpty { return key }
        guard let id = config["id"] as? String, config["keep"] as? Bool != false else { return "" }
        let saved = items[try index(id)]
        guard saved["base"] as? String == base, saved["protocol"] as? String == kind,
              saved["needsKey"] as? Bool == true else { return "" }
        guard let secret = try Keychain.load(account: id) else {
            throw AppError("钥匙串中没有此密钥，请在模型设置中重新填写。")
        }
        return secret
    }
}
