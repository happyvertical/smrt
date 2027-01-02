import Darwin
import Foundation

/// Native bootstrap for isolated platform stores. Nothing here accepts a WebView path.
struct LocalRuntimeStorage {
    enum Failure: Error { case invalidContainer, unsafeDirectory, protectionUnavailable }
    let root: URL

    enum Purpose: String {
        case standalone = "SmrtLocalRuntime"
        case paired = "SmrtPairedComputer"
        case packaged = "SmrtPackagedClient"
    }

    static func prepare(for purpose: Purpose = .standalone) throws -> Self {
        let home = URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true).resolvingSymlinksInPath()
        let support = try FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: false
        )
        return try prepare(home: home, support: support, for: purpose)
    }

    // A simulator may spell the system path /var/... instead of /private/var/....
    // Resolve only the trusted container. Walk its children without following links.
    static func prepare(home: URL, support: URL, for purpose: Purpose = .standalone) throws -> Self {
        let container = home.resolvingSymlinksInPath()
        let expected = container.appendingPathComponent("Library/Application Support", isDirectory: true)
        guard support.resolvingSymlinksInPath().path == expected.path else { throw Failure.invalidContainer }
        let anchor = open(container.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard anchor >= 0 else { throw Failure.invalidContainer }
        defer { close(anchor) }
        let library = try directory("Library", under: anchor, privateMode: false)
        defer { close(library) }
        let parent = try directory("Application Support", under: library, privateMode: false)
        defer { close(parent) }
        let name = purpose.rawValue
        var root = expected.appendingPathComponent(name, isDirectory: true)
        let fd = try directory(name, under: parent, privateMode: true)
        defer { close(fd) }
        if purpose == .paired {
            // A phone credential must not travel to a new device via backup.
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try root.setResourceValues(values)
            return Self(root: root)
        }
        if purpose == .packaged { return Self(root: root) }
        for child in ["state", "data"] {
            let childFD = try directory(child, under: fd, privateMode: true)
            close(childFD)
        }
        return Self(root: root)
    }

    func photoDirectory(for scope: PackagedClientScope) throws -> URL {
        let fd = open(root.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { throw Failure.invalidContainer }
        defer { close(fd) }
        let name = scope.storeID.uuidString
        let child = try Self.directory(name, under: fd, privateMode: true)
        close(child)
        return root.appendingPathComponent(name, isDirectory: true)
    }

    private static func directory(_ name: String, under parent: Int32, privateMode: Bool) throws -> Int32 {
        let created = mkdirat(parent, name, 0o700) == 0
        guard created || errno == EEXIST else { throw Failure.unsafeDirectory }
        let fd = openat(parent, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { throw Failure.unsafeDirectory }
        do {
            var info = stat()
            guard fstat(fd, &info) == 0, info.st_uid == geteuid(),
                  privateMode ? (info.st_mode & 0o7777) == 0o700 : (info.st_mode & 0o022) == 0
            else { throw Failure.unsafeDirectory }
            #if os(iOS) && !targetEnvironment(simulator)
            // Require the app's inherited protection. Never relax the class of
            // an existing directory or silently accept an unprotected sandbox.
            if privateMode {
                var path = [CChar](repeating: 0, count: Int(MAXPATHLEN))
                guard fcntl(fd, F_GETPATH, &path) == 0 else { throw Failure.protectionUnavailable }
                let attrs = try FileManager.default.attributesOfItem(atPath: String(cString: path))
                guard (attrs[.systemFileNumber] as? NSNumber)?.uint64Value == info.st_ino,
                      let protection = attrs[.protectionKey] as? FileProtectionType,
                      protection == .completeUntilFirstUserAuthentication || protection == .complete
                else { throw Failure.protectionUnavailable }
            }
            #endif
            return fd
        } catch {
            close(fd)
            throw error
        }
    }
}
