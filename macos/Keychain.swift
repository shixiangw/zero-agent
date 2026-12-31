import Foundation
import Security

enum Keychain {
    private struct Failure: LocalizedError {
        let status: OSStatus
        var errorDescription: String? {
            "无法访问本机钥匙串，请检查钥匙串是否已解锁并允许访问（错误码 \(status)）。"
        }
    }

    private static func query(_ account: String) throws -> [String: Any] {
        guard let bundleID = Bundle.main.bundleIdentifier, !account.isEmpty else {
            throw Failure(status: errSecParam)
        }
        // 使用 macOS 默认登录钥匙串，限定为本机条目。
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: bundleID + ".api-key",
            kSecAttrAccount as String: account,
            kSecAttrSynchronizable as String: false
        ]
    }

    static func load(account: String) throws -> String? {
        var attributes = try query(account)
        attributes[kSecReturnData as String] = true
        attributes[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(attributes as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw Failure(status: status) }
        guard let data = result as? Data, let secret = String(data: data, encoding: .utf8) else {
            throw Failure(status: errSecDecode)
        }
        return secret
    }

    static func save(_ secret: String, account: String) throws {
        var attributes = try query(account)
        let data = Data(secret.utf8)
        var status = SecItemUpdate(attributes as CFDictionary, [kSecValueData: data] as CFDictionary)
        if status == errSecItemNotFound {
            attributes[kSecValueData as String] = data
            status = SecItemAdd(attributes as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw Failure(status: status) }
    }

    static func remove(account: String) throws {
        let status = SecItemDelete(try query(account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw Failure(status: status)
        }
    }
}
