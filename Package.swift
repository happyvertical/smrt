// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "SmrtIos",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "SmrtIos", targets: ["SmrtIos"])],
    targets: [
        .target(name: "SmrtMobileSupport", path: "packages/smrt-mobile/src/ios"),
        .target(
            name: "SmrtIos",
            dependencies: ["SmrtMobileSupport"],
            path: "packages/smrt-ios/Sources/SmrtIosNative",
            resources: [.copy("Local/launch.mjs")]
        ),
        .testTarget(
            name: "SmrtIosNativeTests",
            dependencies: ["SmrtIos", "SmrtMobileSupport"],
            path: "packages/smrt-ios/Tests/SmrtIosNativeTests"
        ),
    ]
)
