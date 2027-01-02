#if os(iOS)
import UIKit
import UniformTypeIdentifiers
import WebKit

/// One signed client folder and one stable scope per WebView. A hosted
/// return never reaches this object. Dispose it before switching identities.
@MainActor
public final class PackagedBrowserSession {
    public typealias Submit = @MainActor (PackagedSubmission) async throws -> PackagedSubmission.Result
    public var webView: WKWebView { client.webView }
    public let scope: PackagedClientScope
    public let capabilities: [String: Bool]
    private let client: PackagedWebClient

    /// Supply a presenter to enable photos. The optional resume handler starts
    /// an already authorized native transfer, never a site cookie exchange.
    public init(
        scope: PackagedClientScope,
        activeScope: @escaping @MainActor () -> PackagedClientScope?,
        cloudBrowser: CloudBrowserConfiguration? = nil,
        otherTargets: Set<PackagedClientScope.Target> = [],
        presenter: (@MainActor () -> UIViewController?)? = nil,
        submit: Submit? = nil,
        uploadGrant: @escaping @MainActor () -> PackagedClientScope? = { nil },
        resumeUploads: (@MainActor (PackagedClientScope) -> Void)? = nil
    ) throws {
        guard activeScope() == scope, let resources = Bundle.main.resourceURL else {
            throw PackagedClientAssets.Failure.invalidBundle
        }
        self.scope = scope
        self.capabilities = scope.capabilities(cloudBrowser: cloudBrowser != nil, otherTargets: otherTargets)
        var takePhoto: PackagedWebClient.Capture?
        if let presenter {
            let directory = try LocalRuntimeStorage.prepare(for: .packaged).photoDirectory(for: scope)
            let capture = NativePhotoCapture(directory: directory, presenter: presenter)
            takePhoto = { camera in
                let photo = try await capture.capture(preferredSource: camera ? .camera : .photoLibrary)
                return try photo.map { [try Self.metadata($0.fileURL)] } ?? []
            }
        }
        client = try PackagedWebClient(
            resources: resources, capabilities: capabilities, scope: scope, activeScope: activeScope,
            capture: takePhoto, submit: submit, uploadGrant: uploadGrant, resumeUploads: resumeUploads
        )
    }

    public func close() { client.close() }

    private static func metadata(_ url: URL) throws -> [String: Any] {
        let info = try url.resourceValues(forKeys: [.fileSizeKey])
        guard let id = PackagedClientScope.photoID(url), let size = info.fileSize,
              let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType else {
            throw NativePhotoCapture.CaptureError.unreadablePhoto
        }
        return ["id": id.uuidString.lowercased(), "name": url.lastPathComponent,
                "size": size, "mimeType": mime, "lastModified": NSNull()]
    }
}
#endif
