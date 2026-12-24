import AVFoundation
import Foundation
import FoundationModels
import PDFKit
import Speech
import Vision

private let maximumRequestBytes = 52 * 1024
private let maximumPromptBytes = 8 * 1024
private let maximumOutputTokens = 512
private let maximumOutputBytes = 16 * 1024

private struct Request: Decodable {
    let operation: String
    let system: String?
    let prompt: String?
    let maxOutputTokens: Int?
}

private struct Reply: Encodable {
    let code: String
    var text: String? = nil
}

private func readRequest() throws -> Request {
    let input = FileHandle.standardInput
    var bytes = Data()
    while let part = try input.read(upToCount: maximumRequestBytes + 1 - bytes.count), !part.isEmpty {
        bytes.append(part)
        guard bytes.count <= maximumRequestBytes else { throw CocoaError(.fileReadTooLarge) }
    }
    return try JSONDecoder().decode(Request.self, from: bytes)
}

@available(macOS 26, *)
private func status(_ model: SystemLanguageModel) -> String {
    switch model.availability {
    case .available: return "ready"
    case .unavailable(.deviceNotEligible): return "unsupported-hardware"
    case .unavailable(.appleIntelligenceNotEnabled): return "apple-intelligence-disabled"
    case .unavailable(.modelNotReady): return "model-not-ready"
    default: return "runtime-unavailable"
    }
}

@available(macOS 26, *)
private func handle(_ request: Request) async -> Reply {
    let model = SystemLanguageModel.default
    let availability = status(model)
    if request.operation == "status" { return Reply(code: availability) }
    guard request.operation == "complete",
        let system = request.system, let prompt = request.prompt, !prompt.isEmpty,
        system.utf8.count + prompt.utf8.count <= maximumPromptBytes,
        let limit = request.maxOutputTokens, (1...maximumOutputTokens).contains(limit)
    else { return Reply(code: "invalid-request") }
    guard availability == "ready" else { return Reply(code: availability) }

    // One session per request, with the default on-device model and no tools.
    let session = LanguageModelSession(model: model, instructions: system)
    do {
        let response = try await session.respond(
            to: prompt, options: GenerationOptions(maximumResponseTokens: limit))
        guard !response.content.isEmpty, response.content.utf8.count <= maximumOutputBytes else {
            return Reply(code: "runtime-unavailable")
        }
        return Reply(code: "completed", text: response.content)
    } catch LanguageModelSession.GenerationError.refusal,
            LanguageModelSession.GenerationError.guardrailViolation,
            LanguageModelSession.GenerationError.unsupportedLanguageOrLocale {
        return Reply(code: "os-refusal")
    } catch LanguageModelSession.GenerationError.exceededContextWindowSize {
        return Reply(code: "invalid-request")
    } catch LanguageModelSession.GenerationError.assetsUnavailable {
        let current = status(model)
        return Reply(code: current == "ready" ? "model-not-ready" : current)
    } catch LanguageModelSession.GenerationError.rateLimited,
            LanguageModelSession.GenerationError.concurrentRequests {
        return Reply(code: "busy")
    } catch {
        return Reply(code: "runtime-unavailable")
    }
}

// Speech: the same helper started with the one argument `speech`. Standard input
// is one JSON line, then for `speech-transcribe` the recording as raw 16 kHz mono
// 16-bit PCM. The recording stays in memory. SpeechAnalyzer's transcriber only
// runs on this Mac; SFSpeechRecognizer, which may use Apple's servers, is never
// used here, and nothing here opens the microphone. The operations have their own
// names, so a helper from before speech refuses them.

private let speechSampleRate = 16_000.0
/// Two minutes, the longest recording the composer makes, and a little over.
private let maximumSpeechBytes = 125 * 16_000 * 2
private let maximumSpeechHeaderBytes = 1024
private let speechFramesPerBuffer = 8_000

private struct SpeechRequest: Decodable {
    let operation: String
    let language: String
}

private func readSpeechRequest() throws -> (SpeechRequest, Data) {
    let input = FileHandle.standardInput
    let limit = maximumSpeechHeaderBytes + maximumSpeechBytes
    var bytes = Data()
    while let part = try input.read(upToCount: limit + 1 - bytes.count), !part.isEmpty {
        bytes.append(part)
        guard bytes.count <= limit else { throw CocoaError(.fileReadTooLarge) }
    }
    guard let end = bytes.prefix(maximumSpeechHeaderBytes).firstIndex(of: 0x0A) else {
        throw CocoaError(.fileReadCorruptFile)
    }
    let request = try JSONDecoder().decode(SpeechRequest.self, from: bytes[..<end])
    return (request, Data(bytes[bytes.index(after: end)...]))
}

/// The locale to listen in, and whether macOS already has its files. A regional
/// variant that is already here is used before asking for another download.
@available(macOS 26, *)
private func speechLocale(_ language: String) async -> (locale: Locale, installed: Bool)? {
    let wanted = Locale(identifier: language)
    let supported = await SpeechTranscriber.supportedLocale(equivalentTo: wanted)
    // Not `AssetInventory.status`: it only says "installed" once this helper has
    // itself reserved the language, even when macOS already has the files.
    let installed = await SpeechTranscriber.installedLocales
    if let supported, installed.contains(where: {
        $0.identifier(.bcp47) == supported.identifier(.bcp47)
    }) {
        return (supported, true)
    }
    let code = wanted.language.languageCode
    if let near = installed.filter({ $0.language.languageCode == code })
        .min(by: { $0.identifier(.bcp47) < $1.identifier(.bcp47) }) {
        return (near, true)
    }
    guard let supported, supported.language.languageCode == code else { return nil }
    return (supported, false)
}

@available(macOS 26, *)
private func transcribe(_ audio: Data, in locale: Locale) async throws -> Reply {
    let transcriber = SpeechTranscriber(locale: locale, preset: .transcription)
    let formats = await transcriber.availableCompatibleAudioFormats
    guard let format = formats.first(where: {
        $0.sampleRate == speechSampleRate && $0.channelCount == 1
            && $0.commonFormat == .pcmFormatInt16
    }) else { return Reply(code: "runtime-unavailable") }

    let samples = audio.withUnsafeBytes { bytes in
        (0..<audio.count / 2).map {
            Int16(littleEndian: bytes.loadUnaligned(fromByteOffset: $0 * 2, as: Int16.self))
        }
    }
    let (sequence, input) = AsyncStream.makeStream(of: AnalyzerInput.self)
    for start in stride(from: 0, to: samples.count, by: speechFramesPerBuffer) {
        let part = samples[start..<min(start + speechFramesPerBuffer, samples.count)]
        guard let buffer = AVAudioPCMBuffer(
            pcmFormat: format, frameCapacity: AVAudioFrameCount(part.count)),
            let channel = buffer.int16ChannelData?[0]
        else { return Reply(code: "runtime-unavailable") }
        buffer.frameLength = AVAudioFrameCount(part.count)
        for (offset, sample) in part.enumerated() { channel[offset] = sample }
        input.yield(AnalyzerInput(buffer: buffer))
    }
    input.finish()

    let analyzer = SpeechAnalyzer(modules: [transcriber])
    async let heard: String = {
        var text = ""
        for try await result in transcriber.results where result.isFinal {
            text += String(result.text.characters)
        }
        return text
    }()
    if let end = try await analyzer.analyzeSequence(sequence) {
        try await analyzer.finalizeAndFinish(through: end)
    } else {
        await analyzer.cancelAndFinishNow()
    }
    let text = try await heard.trimmingCharacters(in: .whitespacesAndNewlines)
    guard text.utf8.count <= maximumOutputBytes else { return Reply(code: "runtime-unavailable") }
    return text.isEmpty ? Reply(code: "no-speech") : Reply(code: "completed", text: text)
}

@available(macOS 26, *)
private func handleSpeech(_ request: SpeechRequest, _ audio: Data) async -> Reply {
    guard SpeechTranscriber.isAvailable else { return Reply(code: "unsupported-hardware") }
    guard let (locale, installed) = await speechLocale(request.language) else {
        return Reply(code: "unsupported-language")
    }
    do {
        switch request.operation {
        case "speech-status":
            if installed { return Reply(code: "ready") }
            let module = SpeechTranscriber(locale: locale, preset: .transcription)
            switch await AssetInventory.status(forModules: [module]) {
            case .downloading: return Reply(code: "downloading")
            case .supported, .installed: return Reply(code: "language-not-installed")
            default: return Reply(code: "unsupported-language")
            }
        case "speech-install":
            // Only after the person asked: this makes macOS download from Apple.
            if installed { return Reply(code: "ready") }
            let module = SpeechTranscriber(locale: locale, preset: .transcription)
            try await AssetInventory.assetInstallationRequest(supporting: [module])?
                .downloadAndInstall()
            let ready = await speechLocale(request.language)?.installed == true
            return Reply(code: ready ? "ready" : "language-not-installed")
        case "speech-transcribe":
            guard !audio.isEmpty, audio.count.isMultiple(of: 2) else {
                return Reply(code: "invalid-request")
            }
            // Never start listening in a language macOS would first have to fetch.
            guard installed else { return Reply(code: "language-not-installed") }
            return try await transcribe(audio, in: locale)
        default:
            return Reply(code: "invalid-request")
        }
    } catch {
        return Reply(code: "runtime-unavailable")
    }
}

@available(macOS 26, *)
private func speechReply() async -> Reply {
    guard let (request, audio) = try? readSpeechRequest() else {
        return Reply(code: "invalid-request")
    }
    return await handleSpeech(request, audio)
}

// Text recognition: the same helper started with the one argument `ocr`, for PDF
// pages that carry no text. Standard input is one JSON line naming the pages,
// then the PDF. Standard output is one JSON line per page, written as each page
// is read. PDFKit and Vision run on this Mac (macOS 13 or later); nothing is
// downloaded and nothing is sent anywhere.

private let maximumDocumentBytes = 64 * 1024 * 1024
private let maximumDocumentHeaderBytes = 16 * 1024
private let maximumDocumentPages = 1_000
/// Longest side of a rendered page, about 270 dpi for a letter sheet.
private let pageRenderPixels: CGFloat = 3000
private let maximumPageTextCharacters = 32 * 1024

private struct RecognitionRequest: Decodable {
    let pages: [Int]
}

private struct PageText: Encodable {
    let page: Int
    let text: String
    /// The page holds more text than one answer carries.
    let cut: Bool
}

private func render(_ page: PDFPage) -> CGImage? {
    let box = page.bounds(for: .cropBox)
    let turned = page.rotation % 180 != 0
    let size = turned ? CGSize(width: box.height, height: box.width) : box.size
    guard size.width >= 1, size.height >= 1 else { return nil }
    let scale = min(pageRenderPixels / max(size.width, size.height), 8)
    guard let context = CGContext(
        data: nil, width: max(1, Int(size.width * scale)), height: max(1, Int(size.height * scale)),
        bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { return nil }
    context.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: context.width, height: context.height))
    context.scaleBy(x: scale, y: scale)
    page.draw(with: .cropBox, to: context)
    return context.makeImage()
}

@available(macOS 13, *)
private func recognize(_ image: CGImage) throws -> (text: String, cut: Bool) {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.automaticallyDetectsLanguage = true
    try VNImageRequestHandler(cgImage: image).perform([request])
    let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    let text = lines.joined(separator: "\n")
    return (String(text.prefix(maximumPageTextCharacters)), text.count > maximumPageTextCharacters)
}

/// Exit status: 0 every page answered, 2 bad request, 3 unreadable PDF,
/// 4 a page could not be read (the others are still answered).
@available(macOS 13, *)
private func recognizeDocument() -> Int32 {
    let input = FileHandle.standardInput
    let limit = maximumDocumentHeaderBytes + maximumDocumentBytes
    var bytes = Data()
    while true {
        guard let part = try? input.read(upToCount: limit + 1 - bytes.count), !part.isEmpty else { break }
        bytes.append(part)
        if bytes.count > limit { return 2 }
    }
    guard let end = bytes.prefix(maximumDocumentHeaderBytes).firstIndex(of: 0x0A),
        let request = try? JSONDecoder().decode(RecognitionRequest.self, from: bytes[..<end]),
        (1...maximumDocumentPages).contains(request.pages.count)
    else { return 2 }
    guard let document = PDFDocument(data: Data(bytes[bytes.index(after: end)...])),
        !document.isLocked
    else { return 3 }
    var status: Int32 = 0
    for number in request.pages {
        autoreleasepool {
            guard number >= 1, let page = document.page(at: number - 1), let image = render(page),
                let found = try? recognize(image),
                var line = try? JSONEncoder().encode(PageText(page: number, text: found.text, cut: found.cut))
            else { return status = 4 }
            line.append(0x0A)
            if (try? FileHandle.standardOutput.write(contentsOf: line)) == nil { status = 4 }
        }
    }
    return status
}

@main
private enum AppleFoundationModelsBridge {
    static func main() async throws {
        let reply: Reply
        if CommandLine.arguments.dropFirst().first == "ocr" {
            if #available(macOS 13, *) { exit(recognizeDocument()) }
            exit(5)
        }
        if CommandLine.arguments.dropFirst().first == "speech" {
            if #available(macOS 26, *) {
                reply = await speechReply()
            } else {
                reply = Reply(code: "unsupported-os")
            }
            return try FileHandle.standardOutput.write(contentsOf: JSONEncoder().encode(reply))
        }
        if #available(macOS 26, *) {
            if let request = try? readRequest() {
                reply = await handle(request)
            } else {
                reply = Reply(code: "invalid-request")
            }
        } else {
            reply = Reply(code: "unsupported-os")
        }
        try FileHandle.standardOutput.write(contentsOf: JSONEncoder().encode(reply))
    }
}
