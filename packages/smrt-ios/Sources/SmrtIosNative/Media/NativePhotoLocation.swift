#if os(iOS)
import CoreLocation
import Foundation
#if SWIFT_PACKAGE
import SmrtMobileSupport
#endif

/// Explicit, one-shot location metadata. Keep it separate from the photo bytes.
@MainActor
public final class NativePhotoLocation: NSObject, CLLocationManagerDelegate {
    public enum Permission: Equatable, Sendable {
        case granted, denied, notDetermined, unavailable
    }

    public struct Reading: Sendable {
        public let permission: Permission
        public let location: CLLocation?

        /// The portable device state. The existing permission reports the OS grant.
        public let state: String

        fileprivate init(permission: Permission, location: CLLocation?, reduced: Bool = false) {
            self.permission = permission
            self.location = location
            state = LocationOutcome.resolve(
                allowed: permission == .granted, denied: permission == .denied,
                reduced: reduced, hasFix: location != nil
            ).rawValue
        }
    }

    private let enabled: Bool
    private var activeManager: CLLocationManager?
    private var requestedFix = false
    private var pending: CheckedContinuation<Reading, Never>?
    private var timeout: Task<Void, Never>?

    public init(enabled: Bool = false) {
        self.enabled = enabled
    }

    nonisolated static func permission(_ status: CLAuthorizationStatus) -> Permission {
        switch status {
        case .authorizedAlways, .authorizedWhenInUse: return .granted
        case .denied, .restricted: return .denied
        case .notDetermined: return .notDetermined
        @unknown default: return .unavailable
        }
    }

    public func read() async -> Reading {
        guard enabled, activeManager == nil, !Task.isCancelled,
              let usage = Bundle.main.object(forInfoDictionaryKey: "NSLocationWhenInUseUsageDescription") as? String,
              !usage.isEmpty else { return Reading(permission: .unavailable, location: nil) }
        let manager = CLLocationManager()
        activeManager = manager
        requestedFix = false
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                pending = continuation
                manager.delegate = self
                timeout = Task { [weak self] in
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                    self?.finish(manager)
                }
                switch Self.permission(manager.authorizationStatus) {
                case .notDetermined: manager.requestWhenInUseAuthorization()
                case .granted: requestFix(manager)
                case .denied, .unavailable: finish(manager)
                }
            }
        } onCancel: {
            Task { @MainActor in self.finish(manager) }
        }
    }

    private func requestFix(_ manager: CLLocationManager) {
        guard !requestedFix else { return }
        requestedFix = true
        manager.requestLocation()
    }

    private func finish(_ manager: CLLocationManager, location: CLLocation? = nil) {
        guard manager === activeManager, let continuation = pending else { return }
        pending = nil
        activeManager = nil
        timeout?.cancel()
        timeout = nil
        manager.delegate = nil
        manager.stopUpdatingLocation()
        let permission = Self.permission(manager.authorizationStatus)
        continuation.resume(returning: Reading(
            permission: permission, location: permission == .granted ? location : nil,
            reduced: manager.accuracyAuthorization == .reducedAccuracy
        ))
    }

    public nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in
            guard manager === activeManager else { return }
            switch Self.permission(manager.authorizationStatus) {
            case .granted: requestFix(manager)
            case .notDetermined: break
            case .denied, .unavailable: finish(manager)
            }
        }
    }

    public nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        Task { @MainActor in finish(manager, location: locations.last { $0.horizontalAccuracy >= 0 }) }
    }

    public nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in finish(manager) }
    }
}
#endif
