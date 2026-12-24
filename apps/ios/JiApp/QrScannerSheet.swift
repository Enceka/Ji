import AVFoundation
import CoreImage.CIFilterBuiltins
import JiCore
import SwiftUI
import UIKit

enum QrCodeGenerator {
    static func generate(from text: String) -> UIImage? {
        let context = CIContext()
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let outputImage = filter.outputImage else { return nil }
        let scaled = outputImage.transformed(by: CGAffineTransform(scaleX: 8, y: 8))
        guard let cgImg = context.createCGImage(scaled, from: scaled.extent) else { return nil }
        return UIImage(cgImage: cgImg)
    }
}

struct QrScannerSheet: View {
    @Environment(\.jiStyle) private var palette
    @Environment(\.dismiss) private var dismiss
    let onScanned: (String, String) -> Void

    @State private var errorMsg: String? = nil

    var body: some View {
        NavigationStack {
            ZStack {
                if let errorMsg {
                    VStack(spacing: 12) {
                        Text(errorMsg)
                            .font(.subheadline)
                            .foregroundStyle(palette.textSecondary)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 24)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(palette.bgApp)
                } else {
                    QrCameraRepresentable(
                        onCodeFound: { raw in
                            if let parsed = PeerSyncDefaults.parsePeerQrUri(raw) {
                                onScanned(parsed.url, parsed.code)
                                dismiss()
                            } else {
                                errorMsg = "未能识别为「记」同步二维码，请扫描另一台设备同步页上的二维码"
                            }
                        },
                        onError: { msg in
                            errorMsg = msg
                        }
                    )
                    .ignoresSafeArea()

                    VStack {
                        Spacer()
                        Text("将镜头对准另一台设备的同步二维码")
                            .font(.caption)
                            .foregroundStyle(.white)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 8)
                            .background(Color.black.opacity(0.6))
                            .clipShape(palette.controlShape)
                            .padding(.bottom, 32)
                    }
                }
            }
            .navigationTitle("扫码同步")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
        }
    }
}

private struct QrCameraRepresentable: UIViewControllerRepresentable {
    let onCodeFound: (String) -> Void
    let onError: (String) -> Void

    func makeUIViewController(context: Context) -> QrScannerViewController {
        let vc = QrScannerViewController()
        vc.onCodeFound = onCodeFound
        vc.onError = onError
        return vc
    }

    func updateUIViewController(_ uiViewController: QrScannerViewController, context: Context) {}
}

private final class QrScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var onCodeFound: ((String) -> Void)?
    var onError: ((String) -> Void)?

    private let session = AVCaptureSession()
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var didEmit = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            setupCamera()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    if granted {
                        self?.setupCamera()
                    } else {
                        self?.onError?("未获得相机权限，请在系统设置开启或手动填入连接地址")
                    }
                }
            }
        default:
            onError?("未获得相机权限，请在系统设置开启或手动填入连接地址")
        }
    }

    private func setupCamera() {
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input)
        else {
            onError?("当前设备无法启用摄像头，可直接点击附近设备或手动输入地址")
            return
        }
        session.addInput(input)

        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else {
            onError?("无法初始化扫码组件")
            return
        }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: DispatchQueue.main)
        output.metadataObjectTypes = [.qr]

        let preview = AVCaptureVideoPreviewLayer(session: session)
        preview.frame = view.bounds
        preview.videoGravity = .resizeAspectFill
        view.layer.addSublayer(preview)
        previewLayer = preview

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            self?.session.startRunning()
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if session.isRunning {
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                self?.session.stopRunning()
            }
        }
    }

    func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard !didEmit,
              let obj = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
              let str = obj.stringValue,
              !str.isEmpty
        else { return }
        didEmit = true
        session.stopRunning()
        onCodeFound?(str)
    }
}
