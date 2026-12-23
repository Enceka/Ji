// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "JiCore",
    platforms: [
        .iOS(.v17),
        .macOS(.v14),
    ],
    products: [
        .library(
            name: "JiCore",
            targets: ["JiCore"]
        ),
    ],
    targets: [
        .target(
            name: "JiCore",
            linkerSettings: [
                .linkedLibrary("sqlite3"),
            ]
        ),
        .testTarget(
            name: "JiCoreTests",
            dependencies: ["JiCore"]
        ),
    ]
)
