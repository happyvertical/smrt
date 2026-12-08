// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "SmrtCloudBrowser",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "SmrtCloudBrowser", targets: ["SmrtCloudBrowser"])],
    targets: [
        .target(
            name: "SmrtCloudBrowser",
            path: "packages/smrt-ios-cloud-session/Sources/SmrtCloudBrowser"
        ),
        .testTarget(
            name: "SmrtCloudBrowserTests",
            dependencies: ["SmrtCloudBrowser"],
            path: "packages/smrt-ios-cloud-session/Tests/SmrtCloudBrowserTests"
        ),
    ]
)
