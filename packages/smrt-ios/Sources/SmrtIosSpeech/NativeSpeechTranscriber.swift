import Foundation

/// One microphone session at a time. Cancel the calling Task to discard a recording.
@MainActor
public final class NativeSpeechTranscriber {
    public enum Failure: Error {
        case busy, unavailable, permissionDenied, audio, noMatch, recognition
    }

    enum Transcript {
        case partial(String), final(String)
    }

    @MainActor
    protocol Recording: AnyObject {
        func authorize() async throws
        func start(partials: Bool) throws -> AsyncThrowingStream<Transcript, Error>
        func endAudio()
        func stop()
    }

    private let makeRecording: (Locale) throws -> Recording
    private var current: Recording?
    private var finishing = false

    init(makeRecording: @escaping (Locale) throws -> Recording) {
        self.makeRecording = makeRecording
    }

    #if os(iOS)
    public convenience init() {
        self.init { try Microphone(locale: $0) }
    }
    #endif

    /// Stop accepting audio and wait for a final transcript.
    public func finish() {
        guard let current, !finishing else { return }
        finishing = true
        current.endAudio()
    }

    public func transcribe(
        locale: Locale = .current, onPartial: ((String) -> Void)? = nil
    ) async throws -> String {
        try Task.checkCancellation()
        guard current == nil else { throw Failure.busy }
        let recording = try makeRecording(locale)
        current = recording
        defer {
            recording.stop()
            current = nil
            finishing = false
        }
        try await recording.authorize()
        try Task.checkCancellation()
        guard !finishing else { throw CancellationError() }
        for try await transcript in try recording.start(partials: onPartial != nil) {
            try Task.checkCancellation()
            switch transcript {
            case .partial(let text): onPartial?(text)
            case .final(let text):
                guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw Failure.noMatch }
                return text
            }
        }
        try Task.checkCancellation()
        throw Failure.noMatch
    }
}
