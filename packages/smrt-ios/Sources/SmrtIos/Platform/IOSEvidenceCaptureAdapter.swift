import AVFoundation
import CoreLocation
import Foundation
import Photos
import SmrtMobile
import UIKit

/// Adapts native photo capture and location sidecars to the legacy KMP evidence contract.
public final class IOSEvidenceCaptureAdapter: NSObject, EvidenceCapturePlatformAdapter {
    private let presenter: @MainActor () -> UIViewController?
    private let locationEnabled: Bool
    @MainActor private lazy var photoCapture = NativePhotoCapture(
        directory: FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Evidence", isDirectory: true),
        presenter: presenter
    )
    @MainActor private lazy var locationProvider = NativePhotoLocation(enabled: locationEnabled)

    public init(locationEnabled: Bool = false, presenter: (@MainActor () -> UIViewController?)? = nil) {
        self.locationEnabled = locationEnabled
        self.presenter = presenter ?? { IOSEvidenceCaptureAdapter.topViewController() }
    }

    @MainActor
    public func captureOrPickPhoto(request: EvidenceCaptureRequest) async throws -> EvidenceCaptureResult {
        let stem = Self.evidenceAssetId(
            segment: Self.evidenceCaptureSegment(request: request),
            epochMillis: Int64(Date().timeIntervalSince1970 * 1000)
        )
        let camera = request.preferredSource == EvidenceCaptureSource.shared.CAMERA
        let photo = try await photoCapture.capture(preferredSource: camera ? .camera : .photoLibrary, fileStem: stem)
        let location = photo == nil
            ? Self.evidenceLocationMetadata(authorization: .unavailable, snapshot: nil)
            : try await currentLocationMetadata()
        let permissions = EvidenceNativePermissionState(
            cameraStatus: Self.evidenceCameraStatus(
                AVCaptureDevice.authorizationStatus(for: .video),
                cameraAvailable: UIImagePickerController.isSourceTypeAvailable(.camera)
            ),
            photoLibraryStatus: Self.evidencePhotoStatus(PHPhotoLibrary.authorizationStatus(for: .readWrite)),
            locationStatus: location.permissionStatus
        )
        guard let photo else {
            return EvidenceCaptureResult(
                localAsset: nil, location: location, permissions: permissions,
                captureAvailable: true, userMessage: "Capture cancelled."
            )
        }
        let source = photo.source == .camera
            ? EvidenceCaptureSource.shared.CAMERA
            : EvidenceCaptureSource.shared.NATIVE_PICKER
        let asset = finalize(url: photo.fileURL, source: source)
        return EvidenceCaptureResult(
            localAsset: asset, location: location, permissions: permissions,
            captureAvailable: true, userMessage: Self.capturedMessage(asset)
        )
    }

    @MainActor
    public func currentLocationMetadata() async throws -> EvidenceLocationMetadata {
        let reading = await locationProvider.read()
        return Self.evidenceLocationMetadata(
            authorization: reading.permission,
            snapshot: reading.location.map(Self.snapshot(from:))
        )
    }

    /// Reads the stored file and pins it (size + sha256), mapping to a
    /// `stored_offline` or `missing_local_file` asset.
    private func finalize(url: URL, source: String) -> EvidenceAssetRef {
        let attributeSize = (try? FileManager.default.attributesOfItem(atPath: url.path))
            .flatMap { ($0[.size] as? NSNumber)?.int64Value }
        // Verify by reading the bytes we hash: a read failure must NOT mark the
        // asset stored with the sha256 of empty data (a false-positive pin). Carry
        // the on-disk size (if any) for telemetry, but stay `missing_local_file`.
        let data = try? Data(contentsOf: url)
        let verified = data.map { !$0.isEmpty } ?? false
        let sizeBytes: Int64? = verified ? Int64(data?.count ?? 0) : attributeSize
        let sha = verified ? CryptoKitSha256Hasher.sha256Hex(data: data ?? Data()) : ""
        let nowMillis = Int64(Date().timeIntervalSince1970 * 1000)
        return EvidenceAssetRef(
            assetId: url.deletingPathExtension().lastPathComponent,
            localUri: url.absoluteString,
            fileName: url.lastPathComponent,
            contentType: Self.contentType(forExtension: url.pathExtension),
            sizeBytes: sizeBytes.map { KotlinLong(longLong: $0) },
            sha256: sha,
            captureSource: source,
            originalUri: "",
            storageRoot: "app_private",
            relativePath: "Evidence/\(url.lastPathComponent)",
            storageState: verified
                ? EvidenceAssetStorageState.shared.STORED_OFFLINE
                : EvidenceAssetStorageState.shared.MISSING_LOCAL_FILE,
            offlineSafe: verified,
            persistedAt: verified ? SmrtMobileIos.shared.instantFromEpochMillis(epochMillis: nowMillis) : nil
        )
    }

    // MARK: - Top view controller

    @MainActor static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes
        let windowScene = scenes.first { $0.activationState == .foregroundActive } as? UIWindowScene
            ?? scenes.compactMap { $0 as? UIWindowScene }.first
        let keyWindow = windowScene?.windows.first { $0.isKeyWindow } ?? windowScene?.windows.first
        var top = keyWindow?.rootViewController
        while let presented = top?.presentedViewController {
            top = presented
        }
        return top
    }

    // MARK: - Pure mappings (unit-tested, device-free)

    typealias EvidenceLocationAuthorization = NativePhotoLocation.Permission

    struct EvidenceLocationSnapshot {
        let latitude: Double
        let longitude: Double
        let accuracyMeters: Double
        let timestampMillis: Int64
    }

    /// First non-blank context id (sorted by key for determinism), else `evidence`.
    static func evidenceCaptureSegment(request: EvidenceCaptureRequest) -> String {
        let ids = request.contextIds
        let firstValue = ids.keys.sorted()
            .compactMap { key -> String? in
                let value = ids[key] ?? ""
                return value.trimmingCharacters(in: .whitespaces).isEmpty ? nil : value
            }
            .first
        guard let firstValue else { return "evidence" }
        return sanitizeSegment(firstValue)
    }

    static func sanitizeSegment(_ value: String) -> String {
        let sanitized = value.replacingOccurrences(
            of: "[^A-Za-z0-9_-]",
            with: "_",
            options: .regularExpression
        )
        return sanitized.isEmpty ? "evidence" : sanitized
    }

    static func evidenceAssetId(segment: String, epochMillis: Int64) -> String {
        "asset_\(segment)_\(epochMillis)"
    }

    static func contentType(forExtension ext: String) -> String {
        switch ext.lowercased() {
        case "png": return "image/png"
        case "heic", "heif": return "image/heic"
        case "webp": return "image/webp"
        case "gif": return "image/gif"
        default: return "image/jpeg"
        }
    }

    static func evidenceCameraStatus(_ status: AVAuthorizationStatus, cameraAvailable: Bool) -> String {
        guard cameraAvailable else { return EvidencePermissionStatus.shared.UNAVAILABLE }
        switch status {
        case .authorized: return EvidencePermissionStatus.shared.GRANTED
        case .denied, .restricted: return EvidencePermissionStatus.shared.DENIED
        case .notDetermined: return EvidencePermissionStatus.shared.NOT_DETERMINED
        @unknown default: return EvidencePermissionStatus.shared.UNAVAILABLE
        }
    }

    static func evidencePhotoStatus(_ status: PHAuthorizationStatus) -> String {
        switch status {
        case .authorized, .limited: return EvidencePermissionStatus.shared.GRANTED
        case .denied, .restricted: return EvidencePermissionStatus.shared.DENIED
        case .notDetermined: return EvidencePermissionStatus.shared.NOT_DETERMINED
        @unknown default: return EvidencePermissionStatus.shared.UNAVAILABLE
        }
    }

    static func mapLocationAuthorization(_ status: CLAuthorizationStatus) -> EvidenceLocationAuthorization {
        NativePhotoLocation.permission(status)
    }

    static func snapshot(from location: CLLocation) -> EvidenceLocationSnapshot {
        EvidenceLocationSnapshot(
            latitude: location.coordinate.latitude,
            longitude: location.coordinate.longitude,
            accuracyMeters: location.horizontalAccuracy,
            timestampMillis: Int64(location.timestamp.timeIntervalSince1970 * 1000)
        )
    }

    /// Pure projection of location authorization + last-known fix onto the sidecar.
    static func evidenceLocationMetadata(
        authorization: EvidenceLocationAuthorization,
        snapshot: EvidenceLocationSnapshot?
    ) -> EvidenceLocationMetadata {
        switch authorization {
        case .denied:
            return unavailableLocation(EvidencePermissionStatus.shared.DENIED, "permission_denied")
        case .notDetermined:
            return unavailableLocation(EvidencePermissionStatus.shared.NOT_DETERMINED, "permission_not_requested")
        case .unavailable:
            return unavailableLocation(EvidencePermissionStatus.shared.UNAVAILABLE, "authorization_unknown")
        case .granted:
            guard let snapshot else {
                return unavailableLocation(EvidencePermissionStatus.shared.GRANTED, "last_location_unavailable")
            }
            return EvidenceLocationMetadata(
                permissionStatus: EvidencePermissionStatus.shared.GRANTED,
                gpsStatus: "available",
                latitude: String(snapshot.latitude),
                longitude: String(snapshot.longitude),
                accuracyMeters: String(snapshot.accuracyMeters),
                provider: "core_location",
                capturedAt: SmrtMobileIos.shared.instantFromEpochMillis(epochMillis: snapshot.timestampMillis),
                unavailableReason: ""
            )
        }
    }

    private static func unavailableLocation(_ permissionStatus: String, _ reason: String) -> EvidenceLocationMetadata {
        EvidenceLocationMetadata(
            permissionStatus: permissionStatus,
            gpsStatus: "unavailable",
            latitude: "",
            longitude: "",
            accuracyMeters: "",
            provider: "",
            capturedAt: nil,
            unavailableReason: reason
        )
    }

    static func capturedMessage(_ asset: EvidenceAssetRef) -> String {
        if asset.storageState == EvidenceAssetStorageState.shared.STORED_OFFLINE {
            return "Evidence stored offline (\(asset.sizeBytes?.int64Value ?? 0) bytes)."
        }
        return "Capture could not be verified; the local file is missing."
    }
}
