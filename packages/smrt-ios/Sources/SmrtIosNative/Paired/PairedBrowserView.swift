#if os(iOS)
import AVFoundation
import SwiftUI
import VisionKit
import WebKit

/// Native controls stay outside the computer's page. Retain the session for
/// the process lifetime, including when the scene is temporarily dismissed.
@MainActor
public struct PairedBrowserView: View {
    @ObservedObject private var session: PairedBrowserSession
    @State private var ticket = ""
    @State private var scanning = false
    @State private var scannerUnavailable = false
    @State private var confirmingForget = false

    public init(session: PairedBrowserSession) { self.session = session }

    public var body: some View {
        VStack(spacing: 0) {
            if [.connected, .connecting, .offline, .pageUnavailable].contains(session.status) {
                HStack {
                    Label("My computer", systemImage: "desktopcomputer")
                    Spacer()
                    Button("Forget", role: .destructive) { confirmingForget = true }
                        .confirmationDialog("Forget this computer?", isPresented: $confirmingForget) {
                            Button("Forget computer", role: .destructive) { session.forget() }
                        } message: {
                            Text("You will need a new pairing code to reconnect.")
                        }
                }
                .padding()
                Divider()
            }
            Group {
                switch session.status {
                case .idle, .starting, .connecting:
                    ProgressView("Connecting to computer…")
                case .unpaired, .removed:
                    pairingForm
                case .pairing:
                    ProgressView("Pairing…")
                case .forgetting:
                    ProgressView("Forgetting computer…")
                case .offline:
                    ContentUnavailableView {
                        Label("Computer offline", systemImage: "wifi.slash")
                    } description: {
                        Text("Check that the app is running on your computer.")
                    } actions: {
                        Button("Try again") { session.retry() }
                    }
                case .pageUnavailable:
                    ContentUnavailableView {
                        Label("Page unavailable", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text("Your computer is still paired. Try opening its home page again.")
                    } actions: {
                        Button("Try again") { session.retry() }
                    }
                case .connected:
                    if let page = session.webView {
                        ComputerPage(page: page).id(ObjectIdentifier(page))
                    } else {
                        ProgressView("Opening page…")
                    }
                case .failed:
                    ContentUnavailableView("Unable to connect", systemImage: "exclamationmark.triangle",
                        description: Text("Restart the app to try again."))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .task { if session.status == .idle { session.start() } }
    }

    private var pairingForm: some View {
        Form {
            Section {
                if session.status == .removed {
                    Text("This computer removed the pairing.")
                }
                if let problem = session.problem {
                    switch problem {
                    case .unreadable: Text("Check the pairing code and try again.")
                    case .expired: Text("This code expired. Get a new one on your computer.")
                    case .used: Text("This code was already used. Get a new one on your computer.")
                    case .offline: Text("The computer is offline. Check its connection and try again.")
                    case .failed: Text("Pairing failed. Try a new code.")
                    }
                }
                if canScan {
                    Button("Scan QR code", systemImage: "qrcode.viewfinder") {
                        Task {
                            if await AVCaptureDevice.requestAccess(for: .video) {
                                scanning = true
                            } else {
                                scannerUnavailable = true
                            }
                        }
                    }
                }
                if scannerUnavailable { Text("Camera unavailable. Paste the code instead.") }
                SecureField("Pairing code", text: $ticket)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Connect") {
                    let code = ticket
                    ticket = ""
                    session.pair(code)
                }
                .disabled(ticket.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            } header: {
                Text("Connect to my computer")
            } footer: {
                Text("Only use a code from your own computer.")
            }
        }
        .sheet(isPresented: $scanning) {
            NavigationStack {
                PairingScanner { code in
                    scanning = false
                    if let code { ticket = code } else { scannerUnavailable = true }
                }
                .navigationTitle("Scan pairing code")
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { scanning = false }
                    }
                }
            }
        }
    }

    private var canScan: Bool {
        guard let reason = Bundle.main.object(forInfoDictionaryKey: "NSCameraUsageDescription") as? String,
              !reason.isEmpty else { return false }
        return DataScannerViewController.isSupported && DataScannerViewController.isAvailable
    }
}

private struct ComputerPage: UIViewRepresentable {
    let page: WKWebView
    func makeUIView(context: Context) -> WKWebView { page }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

private struct PairingScanner: UIViewControllerRepresentable {
    let complete: (String?) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(complete) }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])])
        scanner.delegate = context.coordinator
        do { try scanner.startScanning() } catch {
            Task { @MainActor in context.coordinator.finish(nil) }
        }
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {}

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.delegate = nil
        scanner.stopScanning()
    }

    @MainActor
    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        private var complete: ((String?) -> Void)?
        init(_ complete: @escaping (String?) -> Void) { self.complete = complete }

        func finish(_ code: String?) {
            let action = complete
            complete = nil
            action?(code)
        }

        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem],
                         allItems: [RecognizedItem]) {
            for case let .barcode(barcode) in items {
                if let value = barcode.payloadStringValue { finish(value); return }
            }
        }

        func dataScanner(_ scanner: DataScannerViewController,
                         becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
            finish(nil)
        }
    }
}
#endif
