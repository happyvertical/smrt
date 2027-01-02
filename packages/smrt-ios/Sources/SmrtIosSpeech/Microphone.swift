#if os(iOS)
import AVFoundation
import Speech

extension NativeSpeechTranscriber {
    @MainActor
    final class Microphone: Recording {
        private static weak var active: Microphone?
        private let recognizer: SFSpeechRecognizer
        private let engine = AVAudioEngine()
        private let request = SFSpeechAudioBufferRecognitionRequest()
        private var task: SFSpeechRecognitionTask?
        private var tapped = false
        private var ended = false

        init(locale: Locale) throws {
            guard let recognizer = SFSpeechRecognizer(locale: locale),
                  recognizer.supportsOnDeviceRecognition else { throw Failure.unavailable }
            self.recognizer = recognizer
            request.requiresOnDeviceRecognition = true
        }

        func authorize() async throws {
            for key in ["NSSpeechRecognitionUsageDescription", "NSMicrophoneUsageDescription"] {
                guard let reason = Bundle.main.object(forInfoDictionaryKey: key) as? String,
                      !reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    throw Failure.permissionDenied
                }
            }
            let status = await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
            }
            try Task.checkCancellation()
            guard !ended else { throw CancellationError() }
            guard status == .authorized, await AVAudioApplication.requestRecordPermission() else {
                throw Failure.permissionDenied
            }
        }

        func start(partials: Bool) throws -> AsyncThrowingStream<Transcript, Error> {
            guard Self.active == nil else { throw Failure.busy }
            guard recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else { throw Failure.unavailable }
            let session = AVAudioSession.sharedInstance()
            do {
                try session.setCategory(.record, mode: .measurement)
                try session.setActive(true)
                Self.active = self
                let node = engine.inputNode
                let format = node.outputFormat(forBus: 0)
                guard format.sampleRate > 0, format.channelCount > 0 else { throw Failure.audio }
                request.shouldReportPartialResults = partials
                node.installTap(onBus: 0, bufferSize: 1024, format: format) { [request] buffer, _ in
                    request.append(buffer)
                }
                tapped = true
                engine.prepare()
                try engine.start()
            } catch {
                throw Failure.audio
            }

            let (stream, output) = AsyncThrowingStream<Transcript, Error>.makeStream()
            task = recognizer.recognitionTask(with: request) { result, error in
                if let result {
                    let text = result.bestTranscription.formattedString
                    if result.isFinal {
                        output.yield(.final(text))
                        output.finish()
                        return
                    }
                    output.yield(.partial(text))
                }
                if let error = error as NSError? {
                    let noMatch = error.domain == "kAFAssistantErrorDomain" && [203, 1110].contains(error.code)
                    output.finish(throwing: noMatch ? Failure.noMatch : Failure.recognition)
                }
            }
            return stream
        }

        func endAudio() {
            guard !ended else { return }
            ended = true
            if tapped {
                engine.inputNode.removeTap(onBus: 0)
                engine.stop()
                request.endAudio()
            }
            if Self.active === self {
                try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                Self.active = nil
            }
        }

        func stop() {
            endAudio()
            task?.cancel()
            task = nil
        }
    }
}
#endif
