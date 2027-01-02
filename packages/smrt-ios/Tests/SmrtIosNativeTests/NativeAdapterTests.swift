import XCTest
import Vision
@testable import SmrtIos
@testable import SmrtIosFoundationModels
@testable import SmrtIosSpeech

final class NativeAdapterTests: XCTestCase {
    func testBarcodeFiltersDoNotWidenPairingOrEmptyRequests() throws {
        for format in NativeBarcode.Format.allCases {
            XCTAssertFalse(format.symbologies.isEmpty)
            for symbol in format.symbologies {
                let code = try XCTUnwrap(NativeBarcode(value: "sample", symbology: symbol, formats: [format]))
                XCTAssertEqual(code.format, format)
                XCTAssertEqual(code.value, "sample")
                XCTAssertEqual(NativeBarcode(value: "sample", symbology: symbol, formats: [.qrCode]) != nil,
                               format == .qrCode)
            }
        }
        XCTAssertNil(NativeBarcode(value: "ticket", symbology: .qr, formats: []))
        XCTAssertNil(NativeBarcode(value: "", symbology: .qr, formats: [.qrCode]))
        XCTAssertEqual(NativeBarcode.Format(rawValue: "ean_13")?.symbologies, [.ean13])
        XCTAssertNil(NativeBarcode.Format(rawValue: "upc_a"))
    }

    func testUnavailableModelsNeverReceiveThePrompt() async {
        for state in [NativeLanguageModel.Availability.disabled, .modelNotReady, .deviceNotEligible, .unavailable] {
            do {
                _ = try await NativeLanguageModel.generate(when: state) {
                    XCTFail("Unavailable model invoked")
                    return "unexpected"
                }
                XCTFail("Expected model refusal")
            } catch {
                XCTAssertEqual(error as? NativeLanguageModel.Failure, .unavailable(state))
            }
        }
    }

    func testModelEmptyOutputAndCancellation() async throws {
        let text = try await NativeLanguageModel.generate(when: .available) { " answer\n" }
        XCTAssertEqual(text, "answer")
        do {
            _ = try await NativeLanguageModel.generate(when: .available) { " \n " }
            XCTFail("Expected empty output failure")
        } catch {
            XCTAssertEqual(error as? NativeLanguageModel.Failure, .emptyOutput)
        }
        let task = Task {
            try await NativeLanguageModel.generate(when: .available) {
                withUnsafeCurrentTask { $0?.cancel() }
                return "late response"
            }
        }
        do {
            _ = try await task.value
            XCTFail("Cancelled generation returned a result")
        } catch is CancellationError {}
    }

    @MainActor
    func testSpeechDenialAndStartupFailureReleaseTheSession() async throws {
        let mic = FakeRecording()
        let transcriber = NativeSpeechTranscriber { _ in mic }
        for failure in [NativeSpeechTranscriber.Failure.permissionDenied, .audio] {
            mic.failure = failure
            do {
                _ = try await transcriber.transcribe()
                XCTFail("Speech should fail")
            } catch {
                XCTAssertEqual(error as? NativeSpeechTranscriber.Failure, failure)
            }
            if failure == .permissionDenied { XCTAssertEqual(mic.starts, 0) }
        }
        XCTAssertEqual(mic.starts, 1)
        XCTAssertEqual(mic.stops, 2)
    }

    @MainActor
    func testSpeechFinalizationAndCancellationCloseTheMicrophone() async throws {
        let mic = FakeRecording()
        let transcriber = NativeSpeechTranscriber { _ in mic }
        mic.onStart = { mic.output.yield(.partial("hello")) }
        var partials = [String]()
        let text = try await transcriber.transcribe { text in
            partials.append(text)
            transcriber.finish()
            transcriber.finish()
        }
        XCTAssertEqual(partials, ["hello"])
        XCTAssertEqual(text, "hello there")
        XCTAssertEqual(mic.ends, 1)
        XCTAssertEqual(mic.stops, 1)

        let started = expectation(description: "Listening")
        mic.onStart = { started.fulfill() }
        let listening = Task { try await transcriber.transcribe() }
        await fulfillment(of: [started], timeout: 2)
        do {
            _ = try await transcriber.transcribe()
            XCTFail("A second session took the microphone")
        } catch {
            XCTAssertEqual(error as? NativeSpeechTranscriber.Failure, .busy)
        }
        listening.cancel()
        do {
            _ = try await listening.value
            XCTFail("Cancelled recording produced a result")
        } catch is CancellationError {}
        XCTAssertEqual(mic.stops, 2)
    }

    @MainActor
    func testCancellationDuringPermissionRequestDoesNotStartTheMicrophone() async throws {
        let mic = FakeRecording()
        mic.onAuthorization = { withUnsafeCurrentTask { $0?.cancel() } }
        let speech = NativeSpeechTranscriber { _ in mic }
        let task = Task { try await speech.transcribe() }
        do {
            _ = try await task.value
            XCTFail("Cancelled recording started")
        } catch is CancellationError {}
        XCTAssertEqual(mic.starts, 0)
        XCTAssertEqual(mic.stops, 1)
    }
}

@MainActor
private final class FakeRecording: NativeSpeechTranscriber.Recording {
    typealias Stream = AsyncThrowingStream<NativeSpeechTranscriber.Transcript, Error>
    var failure: NativeSpeechTranscriber.Failure?
    var output: Stream.Continuation!
    var onAuthorization: (() -> Void)?
    var onStart: (() -> Void)?
    var starts = 0, stops = 0, ends = 0

    func authorize() async throws {
        if failure == .permissionDenied { throw NativeSpeechTranscriber.Failure.permissionDenied }
        onAuthorization?()
    }

    func start(partials: Bool) throws -> Stream {
        starts += 1
        if let failure { throw failure }
        let (stream, continuation) = Stream.makeStream()
        output = continuation
        onStart?()
        return stream
    }

    func endAudio() {
        ends += 1
        output.yield(.final("hello there"))
    }

    func stop() {
        output?.finish()
        stops += 1
    }
}
