// Typecheck against the simulator product as an application, without @testable.
// A policy test on macOS alone cannot detect a missing iOS-only public host.
import Foundation
import SmrtIos
import SmrtIosFoundationModels
import SmrtIosSpeech
import SwiftUI

@MainActor
func standalone(_ start: @escaping LocalBrowserSession.NodeStart) -> LocalBrowserSession {
    let session = LocalBrowserSession(nodeStart: start)
    session.start()
    return session
}

@MainActor
func paired(_ start: @escaping LocalBrowserSession.NodeStart) -> some View {
    let session = PairedBrowserSession(nodeStart: start)
    return PairedBrowserView(session: session)
}

@MainActor
func hosted(_ configuration: CloudBrowserConfiguration, id: UUID) throws -> CloudBrowserSession {
    let session = try CloudBrowserSession(configuration: configuration, shellIdentifier: id)
    session.loadHome()
    return session
}

@MainActor
func packaged(scope: PackagedClientScope, active: @escaping @MainActor () -> PackagedClientScope?) throws
    -> PackagedBrowserSession {
    try PackagedBrowserSession(scope: scope, activeScope: active)
}

@MainActor
func scan(_ read: @escaping (String) -> Void) -> some View {
    NativeBarcodeScanner(formats: [.qrCode, .ean13, .code128]) { result in
        if case .success(let code) = result { read(code.value) }
    }
}

@MainActor
func dictate(_ partial: @escaping (String) -> Void) async throws -> String {
    try await NativeSpeechTranscriber().transcribe(onPartial: partial)
}

func generate(_ prompt: String) async throws -> String? {
    guard NativeLanguageModel.availability == .available else { return nil }
    return try await NativeLanguageModel.generate(prompt: prompt)
}
