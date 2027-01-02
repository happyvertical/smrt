// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "SmrtIos",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "SmrtIos", targets: ["SmrtIos"]),
        .library(name: "SmrtIosSpeech", targets: ["SmrtIosSpeech"]),
        .library(name: "SmrtIosFoundationModels", targets: ["SmrtIosFoundationModels"]),
    ],
    targets: [
        .target(name: "SmrtMobileSupport", path: "packages/smrt-mobile/src/ios"),
        .target(
            name: "SmrtIos",
            dependencies: ["SmrtMobileSupport"],
            path: "packages/smrt-ios/Sources/SmrtIosNative",
            resources: [.copy("Local/launch.mjs")]
        ),
        .target(name: "SmrtIosSpeech", path: "packages/smrt-ios/Sources/SmrtIosSpeech"),
        .target(name: "SmrtIosFoundationModels", path: "packages/smrt-ios/Sources/SmrtIosFoundationModels"),
        .testTarget(
            name: "SmrtIosNativeTests",
            dependencies: ["SmrtIos", "SmrtMobileSupport", "SmrtIosSpeech", "SmrtIosFoundationModels"],
            path: "packages/smrt-ios/Tests/SmrtIosNativeTests"
        ),
    ]
)
