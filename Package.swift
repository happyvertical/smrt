// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "SmrtIos",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "SmrtIos", targets: ["SmrtIos"])],
    targets: [
        .target(
            name: "SmrtIos",
            path: "packages/smrt-ios/Sources/SmrtIosNative"
        ),
        .testTarget(
            name: "SmrtIosNativeTests",
            dependencies: ["SmrtIos"],
            path: "packages/smrt-ios/Tests/SmrtIosNativeTests"
        ),
    ]
)
