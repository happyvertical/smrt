import Foundation
import FoundationModels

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

@main
private enum AppleFoundationModelsBridge {
    static func main() async throws {
        let reply: Reply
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
