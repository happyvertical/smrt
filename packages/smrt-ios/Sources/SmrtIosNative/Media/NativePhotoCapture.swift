#if os(iOS)
import AVFoundation
import Foundation
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// Native-only camera and system picker for one app's presented scene.
@MainActor
public final class NativePhotoCapture: NSObject, UIImagePickerControllerDelegate,
    UINavigationControllerDelegate, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
    public enum Source: Sendable {
        case camera, photoLibrary
    }

    public struct Photo: Sendable {
        public let fileURL: URL
        public let source: Source
    }

    public enum CaptureError: Error {
        case busy, noPresenter, unreadablePhoto
    }

    private let presenter: @MainActor () -> UIViewController?
    private let directory: URL
    private var capturing = false
    private var pending: CheckedContinuation<URL?, Error>?
    private weak var pickerView: UIViewController?
    private var destinationStem: URL?

    /// Supply a directory in this app's private container and its owning scene's presenter.
    public init(directory: URL, presenter: @escaping @MainActor () -> UIViewController?) {
        self.directory = directory
        self.presenter = presenter
    }

    /// The system photo picker is available without granting full library access.
    /// An unavailable or denied camera falls back to the picker.
    public func capture(preferredSource: Source, fileStem: String = "photo") async throws -> Photo? {
        guard !capturing else { throw CaptureError.busy }
        capturing = true
        defer { capturing = false }
        try Task.checkCancellation()
        let source: Source
        if preferredSource == .camera, await Self.cameraAllowed() {
            source = .camera
        } else {
            source = .photoLibrary
        }
        try Task.checkCancellation()
        guard let presenter = presenter(), presenter.viewIfLoaded?.window != nil,
              presenter.presentedViewController == nil, !presenter.isBeingDismissed else {
            throw CaptureError.noPresenter
        }
        try FileManager.default.createDirectory(
            at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700]
        )
        destinationStem = directory.appendingPathComponent(
            "\(Self.safeStem(fileStem))-\(UUID().uuidString.lowercased())"
        )
        defer { destinationStem = nil }
        let picker: UIViewController
        if source == .camera {
            let controller = UIImagePickerController()
            controller.sourceType = .camera
            controller.delegate = self
            picker = controller
        } else {
            var configuration = PHPickerConfiguration()
            configuration.filter = .images
            configuration.selectionLimit = 1
            let controller = PHPickerViewController(configuration: configuration)
            controller.delegate = self
            picker = controller
        }
        pickerView = picker
        defer { pickerView = nil }
        let file = try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                pending = continuation
                presenter.present(picker, animated: true)
                picker.presentationController?.delegate = self
            }
        } onCancel: {
            Task { @MainActor in
                guard self.pickerView === picker, let continuation = self.takePending() else { return }
                picker.dismiss(animated: true)
                continuation.resume(throwing: CancellationError())
            }
        }
        if Task.isCancelled {
            if let file { try? FileManager.default.removeItem(at: file) }
            throw CancellationError()
        }
        return file.map { Photo(fileURL: $0, source: source) }
    }

    static func safeStem(_ stem: String) -> String {
        let safe = stem.prefix(96).replacingOccurrences(of: "[^A-Za-z0-9_-]", with: "_", options: .regularExpression)
        return safe.isEmpty ? "photo" : safe
    }

    private static func cameraAllowed() async -> Bool {
        guard UIImagePickerController.isSourceTypeAvailable(.camera),
              let description = Bundle.main.object(forInfoDictionaryKey: "NSCameraUsageDescription") as? String,
              !description.isEmpty else { return false }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: return true
        case .notDetermined: return await AVCaptureDevice.requestAccess(for: .video)
        default: return false
        }
    }

    private func takePending() -> CheckedContinuation<URL?, Error>? {
        defer { pending = nil }
        return pending
    }

    public func imagePickerController(
        _ picker: UIImagePickerController,
        didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
        guard pickerView === picker, let continuation = takePending() else { return }
        picker.dismiss(animated: true)
        do {
            guard let image = info[.originalImage] as? UIImage,
                  let data = image.jpegData(compressionQuality: 0.95), !data.isEmpty,
                  let destination = destinationStem?.appendingPathExtension("jpg") else {
                throw CaptureError.unreadablePhoto
            }
            try data.write(to: destination, options: [.atomic, .completeFileProtection])
            continuation.resume(returning: destination)
        } catch {
            continuation.resume(throwing: error)
        }
    }

    public func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        guard pickerView === picker else { return }
        picker.dismiss(animated: true)
        takePending()?.resume(returning: nil)
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        guard pickerView === picker, let continuation = takePending() else { return }
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider, let destinationStem else {
            continuation.resume(returning: nil)
            return
        }
        let identifier = provider.registeredTypeIdentifiers.first {
            UTType($0)?.conforms(to: .image) == true
        } ?? UTType.image.identifier
        provider.loadFileRepresentation(forTypeIdentifier: identifier) { file, error in
            do {
                if let error { throw error }
                guard let file else { throw CaptureError.unreadablePhoto }
                // The provider may delete its temporary file when this callback returns.
                let scoped = file.startAccessingSecurityScopedResource()
                defer { if scoped { file.stopAccessingSecurityScopedResource() } }
                let source = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
                guard source.isRegularFile == true, source.isSymbolicLink != true else {
                    throw CaptureError.unreadablePhoto
                }
                let fileType = UTType(filenameExtension: file.pathExtension)
                guard let type = [fileType, UTType(identifier)].compactMap({ $0 })
                    .first(where: { $0.conforms(to: .image) && $0.preferredFilenameExtension != nil }),
                    let ext = type.preferredFilenameExtension else { throw CaptureError.unreadablePhoto }
                let destination = destinationStem.appendingPathExtension(ext)
                do {
                    try FileManager.default.copyItem(at: file, to: destination)
                    try FileManager.default.setAttributes(
                        [.protectionKey: FileProtectionType.complete], ofItemAtPath: destination.path
                    )
                    let info = try destination.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
                    guard info.isRegularFile == true, (info.fileSize ?? 0) > 0 else {
                        throw CaptureError.unreadablePhoto
                    }
                } catch {
                    try? FileManager.default.removeItem(at: destination)
                    throw error
                }
                continuation.resume(returning: destination)
            } catch {
                continuation.resume(throwing: error)
            }
        }
    }

    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard pickerView === presentationController.presentedViewController else { return }
        takePending()?.resume(returning: nil)
    }
}
#endif
