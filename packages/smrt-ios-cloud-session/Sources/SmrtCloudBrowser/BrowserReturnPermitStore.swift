import Foundation
#if os(iOS)
import Security
#endif

protocol BrowserReturnPermitStore {
    func read() throws -> Data?
    func write(_ permit: Data?) throws
}

/// A pending file alone cannot admit a recovered return. An independent permit
/// can disarm it when both file replacement and removal are unavailable.
struct AuthorizedBrowserReturnStore: BrowserReturnStore {
    let records: any BrowserReturnStore
    let permits: any BrowserReturnPermitStore

    private enum PermitError: Error {
        case unavailable
    }

    func read() throws -> PendingBrowserReturn? {
        guard var record = try records.read() else { return nil }
        if record.phase == .awaitingReturn, try permits.read() != permit(for: record) {
            record.phase = .restartRequired
            record.stateDigest = nil
        }
        return record
    }

    func write(_ record: PendingBrowserReturn?) throws {
        if let record, record.phase == .awaitingReturn {
            try records.write(record)
            try permits.write(permit(for: record))
            return
        }

        if let record, record.phase == .returning, try permits.read() != permit(for: record) {
            throw PermitError.unavailable
        }

        // A committed file transition suffices if Keychain is unavailable.
        // Attempt revocation first so file failure still disarms cold recovery.
        try? permits.write(nil)
        try records.write(record)
    }

    private func permit(for record: PendingBrowserReturn) -> Data {
        digest(record.attempt.uuidString + ":" + record.configuration.base64EncodedString())
    }
}

#if os(iOS)
struct KeychainBrowserReturnPermitStore: BrowserReturnPermitStore {
    let shellIdentifier: UUID

    private var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.happyvertical.smrt.cloud-browser.return",
            kSecAttrAccount as String: shellIdentifier.uuidString,
        ]
    }

    func read() throws -> Data? {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        try requireSuccess(status)
        guard let permit = item as? Data else { throw KeychainError.invalidItem }
        return permit
    }

    func write(_ permit: Data?) throws {
        guard let permit else {
            let status = SecItemDelete(query as CFDictionary)
            if status != errSecItemNotFound { try requireSuccess(status) }
            return
        }
        let update = [kSecValueData as String: permit]
        let status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound {
            var item = query
            item[kSecValueData as String] = permit
            item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            try requireSuccess(SecItemAdd(item as CFDictionary, nil))
        } else {
            try requireSuccess(status)
        }
    }

    private func requireSuccess(_ status: OSStatus) throws {
        if status != errSecSuccess { throw KeychainError.status(status) }
    }

    private enum KeychainError: Error {
        case invalidItem
        case status(OSStatus)
    }
}
#endif
