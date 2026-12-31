/// Wire values shared with the mobile TypeScript location contract.
public enum LocationOutcome: String, Sendable {
    case granted
    case approximate
    case denied
    case unavailable

    public static func resolve(allowed: Bool, denied: Bool, reduced: Bool, hasFix: Bool) -> Self {
        if denied { return .denied }
        guard allowed && hasFix else { return .unavailable }
        return reduced ? .approximate : .granted
    }
}
