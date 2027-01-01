// Typecheck against the simulator product as an application, without @testable.
// A policy test on macOS alone cannot detect a missing iOS-only public host.
import Foundation
import SmrtIos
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
