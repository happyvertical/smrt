import Vision

public struct NativeBarcode: Sendable, Equatable {
    public let value: String
    public let format: Format

    public enum Format: String, CaseIterable, Sendable {
        case qrCode = "qr_code", aztec, codabar, dataMatrix = "data_matrix"
        case code39 = "code_39", code93 = "code_93", code128 = "code_128"
        case ean8 = "ean_8", ean13 = "ean_13", itf, pdf417, upcE = "upc_e"

        var symbologies: [VNBarcodeSymbology] {
            switch self {
            case .qrCode: return [.qr]
            case .aztec: return [.aztec]
            case .codabar: return [.codabar]
            case .dataMatrix: return [.dataMatrix]
            case .code39: return [.code39, .code39Checksum, .code39FullASCII, .code39FullASCIIChecksum]
            case .code93: return [.code93, .code93i]
            case .code128: return [.code128]
            case .ean8: return [.ean8]
            case .ean13: return [.ean13]
            case .itf: return [.i2of5, .i2of5Checksum, .itf14]
            case .pdf417: return [.pdf417]
            case .upcE: return [.upce]
            }
        }
    }

    init?(value: String?, symbology: VNBarcodeSymbology, formats: Set<Format>) {
        guard let value, !value.isEmpty,
              let format = formats.first(where: { $0.symbologies.contains(symbology) }) else { return nil }
        self.value = value
        self.format = format
    }
}

#if os(iOS)
import SwiftUI
import VisionKit

/// Present after a user action. Dismiss the view to cancel or after receiving one result.
@MainActor
public struct NativeBarcodeScanner: View {
    public enum Failure: Error {
        case unsupportedFormats, permissionDenied, unavailable
    }

    private let formats: Set<NativeBarcode.Format>
    private let complete: (Result<NativeBarcode, Failure>) -> Void

    public init(formats: Set<NativeBarcode.Format> = Set(NativeBarcode.Format.allCases),
                complete: @escaping (Result<NativeBarcode, Failure>) -> Void) {
        self.formats = formats
        self.complete = complete
    }

    public static var isSupported: Bool {
        guard let reason = Bundle.main.object(forInfoDictionaryKey: "NSCameraUsageDescription") as? String,
              !reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        return DataScannerViewController.isSupported
    }

    public var body: some View {
        // A changed filter must replace the scanner. VisionKit treats an empty filter as unrestricted.
        Session(formats: formats, complete: complete).id(formats)
    }

    private struct Session: View {
        let formats: Set<NativeBarcode.Format>
        let complete: (Result<NativeBarcode, Failure>) -> Void
        @State private var authorized = false

        var body: some View {
            if authorized {
                Preview(formats: formats, complete: complete)
            } else {
                ProgressView().task {
                    guard !Task.isCancelled else { return }
                    guard !formats.isEmpty else { return complete(.failure(.unsupportedFormats)) }
                    guard NativeBarcodeScanner.isSupported else { return complete(.failure(.unavailable)) }
                    let allowed = await NativePhotoCapture.cameraAllowed()
                    guard !Task.isCancelled else { return }
                    guard allowed else { return complete(.failure(.permissionDenied)) }
                    guard DataScannerViewController.isAvailable else { return complete(.failure(.unavailable)) }
                    authorized = true
                }
            }
        }
    }

    private struct Preview: UIViewControllerRepresentable {
        let formats: Set<NativeBarcode.Format>
        let complete: (Result<NativeBarcode, Failure>) -> Void

        func makeCoordinator() -> Coordinator { Coordinator(formats, complete) }

        func makeUIViewController(context: Context) -> DataScannerViewController {
            let scanner = DataScannerViewController(
                recognizedDataTypes: [.barcode(symbologies: formats.flatMap(\.symbologies))],
                isHighlightingEnabled: true
            )
            scanner.delegate = context.coordinator
            do { try scanner.startScanning() } catch {
                Task { @MainActor in context.coordinator.finish(scanner, .failure(.unavailable)) }
            }
            return scanner
        }

        func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
            if context.coordinator.complete != nil { context.coordinator.complete = complete }
        }

        static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
            coordinator.complete = nil
            scanner.delegate = nil
            scanner.stopScanning()
        }

        @MainActor
        final class Coordinator: NSObject, DataScannerViewControllerDelegate {
            let formats: Set<NativeBarcode.Format>
            var complete: ((Result<NativeBarcode, Failure>) -> Void)?

            init(_ formats: Set<NativeBarcode.Format>, _ complete: @escaping (Result<NativeBarcode, Failure>) -> Void) {
                self.formats = formats
                self.complete = complete
            }

            func finish(_ scanner: DataScannerViewController, _ result: Result<NativeBarcode, Failure>) {
                guard let complete else { return }
                self.complete = nil
                scanner.delegate = nil
                scanner.stopScanning()
                complete(result)
            }

            func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem],
                             allItems: [RecognizedItem]) {
                for case let .barcode(barcode) in items {
                    if let scan = NativeBarcode(value: barcode.payloadStringValue,
                                                symbology: barcode.observation.symbology, formats: formats) {
                        finish(scanner, .success(scan))
                        return
                    }
                }
            }

            func dataScanner(_ scanner: DataScannerViewController,
                             becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
                finish(scanner, .failure(.unavailable))
            }
        }
    }
}
#endif
