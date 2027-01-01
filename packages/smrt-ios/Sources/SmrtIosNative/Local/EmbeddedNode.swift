import Darwin
import Foundation

/// Both local execution and desktop pairing use the same process-wide Node
/// runtime. An embedded runtime cannot be started twice, even after an exit.
@MainActor
final class EmbeddedNode {
    typealias Start = @Sendable (Int32, UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>) -> Int32
    static let shared = EmbeddedNode()
    private var started = false

    func start(
        _ run: @escaping Start, arguments: [String],
        ready: @escaping @MainActor @Sendable (Data) -> Void,
        exited: @escaping @MainActor @Sendable () -> Void
    ) -> Bool {
        guard !started else { return false }
        started = true
        let pipe = Pipe()
        let command = ["node"] + arguments + [String(pipe.fileHandleForWriting.fileDescriptor)]
        let thread = Thread {
            var argv = command.map { strdup($0) }
            defer {
                argv.forEach { free($0) }
                try? pipe.fileHandleForWriting.close()
                Task { @MainActor in exited() }
            }
            guard argv.allSatisfy({ $0 != nil }) else { return }
            argv.append(nil)
            _ = run(Int32(command.count), &argv)
        }
        thread.stackSize = 8 * 1024 * 1024
        thread.start()

        // A single write no larger than PIPE_BUF. The native thread owns both
        // descriptors, so Node never closes a descriptor that might be reused.
        DispatchQueue.global(qos: .userInitiated).async {
            var buffer = [UInt8](repeating: 0, count: 513)
            let count = Darwin.read(pipe.fileHandleForReading.fileDescriptor, &buffer, buffer.count)
            let handoff = Data(buffer.prefix(max(0, count)))
            Task { @MainActor in ready(handoff) }
        }
        return true
    }
}
