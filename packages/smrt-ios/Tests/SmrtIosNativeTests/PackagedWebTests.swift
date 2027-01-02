#if os(macOS)
import AppKit
@testable import SmrtIos
import WebKit
import XCTest

/// Exercise the iOS client's WebKit implementation, with a built copy of
/// smrt-web. Device camera and hosted identity remain separate native tests.
@available(macOS 14.0, *)
final class PackagedWebTests: XCTestCase {
    @MainActor
    func testScopedOutboxOnRealWebKit() async throws {
        guard let script = ProcessInfo.processInfo.environment["SMRT_IOS_CLIENT_JS"] else {
            throw XCTSkip("See PACKAGED-CLIENT.md to build the browser consumer")
        }
        _ = NSApplication.shared
        let resources = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: resources) }
        let directory = resources.appendingPathComponent("smrt-client")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: URL(fileURLWithPath: script), to: directory.appendingPathComponent("app.js"))
        try Data(#"<!doctype html><body><script src="/app.js"></script></body>"#.utf8)
            .write(to: directory.appendingPathComponent("index.html"))

        let installation = UUID().uuidString
        func scope(_ tenant: String) throws -> PackagedClientScope {
            try XCTUnwrap(PackagedClientScope(connection: "active", target: .cloud, installation: installation,
                                              principal: "user", tenant: tenant, destination: "server", contract: "v1"))
        }
        let first = try scope("first")
        let other = try scope("other")
        addTeardownBlock { @MainActor in
            for id in [first.storeID, other.storeID] {
                // The WebKit network process can release its handle a
                // little later than the view that last mounted this store.
                for attempt in 0...30 {
                    do {
                        try await WKWebsiteDataStore.remove(forIdentifier: id)
                        break
                    } catch where attempt < 30 {
                        try await Task.sleep(for: .milliseconds(100))
                    }
                }
            }
        }
        var active: PackagedClientScope? = first
        var grant: PackagedClientScope?
        var receipts: [String] = []
        var resumes = 0
        var captures = 0

        func launch(_ scope: PackagedClientScope) async throws -> PackagedWebClient {
            let client = try PackagedWebClient(
                resources: resources, capabilities: scope.capabilities(cloudBrowser: true, otherTargets: []),
                scope: scope, activeScope: { active },
                capture: { camera in
                    XCTAssertTrue(camera)
                    captures += 1
                    return []
                },
                submit: { item in
                    XCTAssertEqual(item.scope, first)
                    receipts.append(item.idempotencyKey)
                    return .applied(idempotencyKey: item.idempotencyKey)
                }, uploadGrant: { grant }, resumeUploads: { _ in resumes += 1 }
            )
            for _ in 0..<100 {
                try await Task.sleep(for: .milliseconds(100))
                let state = try await client.webView.evaluateJavaScript("window.failure || (window.ready ? 'ok' : '')")
                if let value = state as? String, !value.isEmpty {
                    XCTAssertEqual(value, "ok")
                    return client
                }
            }
            XCTFail("Packaged client did not mount on \(String(describing: client.webView.url))")
            throw URLError(.timedOut)
        }

        func run(_ client: PackagedWebClient, _ body: String) async throws -> String {
            let value = try await client.webView.callAsyncJavaScript(body, contentWorld: .page)
            return try XCTUnwrap(value as? String)
        }
        do {
            let client = try await launch(first)
            let outcome = try await run(client, """
                await capturePhoto();
                const id = await queue.save({payload:{note:'offline'}});
                await queue.publish(id);
                await queue.dispose();
                return resumeUploads().then(() => "accepted", e => e.message);
            """)
            XCTAssertEqual(outcome, "sign-in-required")
            XCTAssertTrue(receipts.isEmpty)
            XCTAssertEqual(captures, 1)
            active = nil
            let stale = try await run(client, "return capturePhoto().then(() => 'accepted', e => e.message)")
            XCTAssertEqual(stale, "closed")
            XCTAssertEqual(captures, 1)
            client.close()
        }
        active = other
        grant = other
        do {
            let client = try await launch(other)
            let count = try await run(client, "const rows = await queue.snapshot(); await queue.dispose(); return String(rows.length)")
            XCTAssertEqual(count, "0")
            XCTAssertTrue(receipts.isEmpty)
            client.close()
        }
        active = first
        do {
            let client = try await launch(first)
            let note = try await run(client, "return (await queue.snapshot())[0].payload.note")
            XCTAssertEqual(note, "offline")
            XCTAssertTrue(receipts.isEmpty)
            grant = first
            let count = try await run(client, """
                await resumeUploads();
                await queue.resume();
                for (let i=0; i<100 && (await queue.snapshot()).length; i++)
                  await new Promise(r=>setTimeout(r,25));
                await queue.resume();
                const rows = await queue.snapshot();
                await queue.dispose();
                return String(rows.length);
            """)
            XCTAssertEqual(count, "0")
            XCTAssertEqual(receipts.count, 1)
            XCTAssertEqual(resumes, 1)
            client.close()
        }
    }
}
#endif
