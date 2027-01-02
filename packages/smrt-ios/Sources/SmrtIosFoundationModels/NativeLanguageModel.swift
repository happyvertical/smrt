import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

/// A fresh local session per prompt. Apps own prompts, output parsing and any network policy.
public enum NativeLanguageModel {
    public enum Availability: Sendable {
        case available, modelNotReady, deviceNotEligible, disabled, unavailable
    }

    public enum Failure: Error, Equatable {
        case unavailable(Availability), emptyOutput
    }

    public static var availability: Availability {
        #if canImport(FoundationModels)
        if #available(iOS 26, macOS 26, *) {
            switch SystemLanguageModel.default.availability {
            case .available: return .available
            case .unavailable(.modelNotReady): return .modelNotReady
            case .unavailable(.deviceNotEligible): return .deviceNotEligible
            case .unavailable(.appleIntelligenceNotEnabled): return .disabled
            default: return .unavailable
            }
        }
        #endif
        return .unavailable
    }

    public static func generate(prompt: String) async throws -> String {
        try await generate(when: availability) {
            #if canImport(FoundationModels)
            if #available(iOS 26, macOS 26, *) {
                let session = LanguageModelSession(model: .default)
                return try await session.respond(to: prompt).content
            }
            #endif
            throw Failure.unavailable(.unavailable)
        }
    }

    static func generate(when status: Availability, respond: () async throws -> String) async throws -> String {
        try Task.checkCancellation()
        guard status == .available else { throw Failure.unavailable(status) }
        let text = try await respond().trimmingCharacters(in: .whitespacesAndNewlines)
        try Task.checkCancellation()
        guard !text.isEmpty else { throw Failure.emptyOutput }
        return text
    }
}
