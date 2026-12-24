package app.ji.ui

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.graphics.ImageFormat
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.view.Surface
import android.view.TextureView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.ji.core.PeerSyncDefaults
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeWriter
import java.util.concurrent.atomic.AtomicBoolean

fun generateQrImageBitmap(text: String, sizePx: Int = 360): ImageBitmap? {
    if (text.isBlank()) return null
    return runCatching {
        val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, sizePx, sizePx)
        val pixels = IntArray(sizePx * sizePx)
        for (y in 0 until sizePx) {
            val rowOffset = y * sizePx
            for (x in 0 until sizePx) {
                pixels[rowOffset + x] = if (matrix.get(x, y)) AndroidColor.BLACK else AndroidColor.WHITE
            }
        }
        val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
        bmp.setPixels(pixels, 0, sizePx, 0, 0, sizePx, sizePx)
        bmp.asImageBitmap()
    }.getOrNull()
}

@Composable
fun QrScannerDialog(
    palette: JiPalette,
    onScanned: (url: String, code: String) -> Unit,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    var errorMsg by remember { mutableStateOf<String?>(null) }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(modifier = Modifier.fillMaxSize().background(Color.Black)) {
            Camera2QrPreview(
                context = context,
                onScanned = onScanned,
                onError = { errorMsg = it },
                modifier = Modifier.fillMaxSize(),
            )

            // Viewfinder reticle
            Box(
                modifier = Modifier
                    .size(230.dp)
                    .align(Alignment.Center)
                    .border(2.dp, Color.White.copy(alpha = 0.88f), RoundedCornerShape(18.dp)),
            )

            Column(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .fillMaxWidth()
                    .padding(top = 48.dp, start = 20.dp, end = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    "对准另一台设备的同步二维码",
                    color = Color.White,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(Color.Black.copy(alpha = 0.58f))
                        .padding(horizontal = 14.dp, vertical = 7.dp),
                )
                errorMsg?.let { msg ->
                    Text(
                        msg,
                        color = Color(0xFFFFD6D6),
                        fontSize = 12.sp,
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .background(Color.Black.copy(alpha = 0.72f))
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                }
            }

            Button(
                onClick = onDismiss,
                colors = ButtonDefaults.buttonColors(containerColor = palette.bgSurface, contentColor = palette.textPrimary),
                shape = RoundedCornerShape(999.dp),
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 42.dp),
            ) {
                Text("取消扫码", fontSize = 14.sp)
            }
        }
    }
}

@SuppressLint("MissingPermission")
@Composable
private fun Camera2QrPreview(
    context: Context,
    onScanned: (url: String, code: String) -> Unit,
    onError: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val mainHandler = remember { Handler(Looper.getMainLooper()) }
    val holder = remember { CameraSessionHolder() }

    DisposableEffect(Unit) {
        onDispose { holder.release() }
    }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            TextureView(ctx).apply {
                surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                    override fun onSurfaceTextureAvailable(surfaceTexture: SurfaceTexture, width: Int, height: Int) {
                        holder.start(context, surfaceTexture, mainHandler, onScanned, onError)
                    }

                    override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) {}
                    override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
                        holder.release()
                        return true
                    }

                    override fun onSurfaceTextureUpdated(surface: SurfaceTexture) {}
                }
            }
        },
    )
}

private class CameraSessionHolder {
    private val found = AtomicBoolean(false)
    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var imageReader: ImageReader? = null
    private var previewSurface: Surface? = null
    private var bgThread: HandlerThread? = null
    private var bgHandler: Handler? = null
    private var lastDecodeMs: Long = 0L

    private val qrReader = MultiFormatReader().apply {
        setHints(
            mapOf(
                DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
                DecodeHintType.TRY_HARDER to true,
            ),
        )
    }

    @SuppressLint("MissingPermission")
    fun start(
        context: Context,
        surfaceTexture: SurfaceTexture,
        mainHandler: Handler,
        onScanned: (url: String, code: String) -> Unit,
        onError: (String) -> Unit,
    ) {
        release()
        found.set(false)

        val thread = HandlerThread("ji-qr-cam").also { it.start() }
        val handler = Handler(thread.looper)
        bgThread = thread
        bgHandler = handler

        val manager = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
        if (manager == null) {
            mainHandler.post { onError("当前设备不支持相机") }
            return
        }

        val cameraId = runCatching {
            manager.cameraIdList.firstOrNull { id ->
                manager.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
            } ?: manager.cameraIdList.firstOrNull()
        }.getOrNull()

        if (cameraId == null) {
            mainHandler.post { onError("未检测到可用摄像头") }
            return
        }

        val reader = ImageReader.newInstance(640, 480, ImageFormat.YUV_420_888, 2)
        imageReader = reader
        reader.setOnImageAvailableListener({ ir ->
            val image = ir.acquireLatestImage() ?: return@setOnImageAvailableListener
            try {
                if (found.get()) return@setOnImageAvailableListener
                val now = System.currentTimeMillis()
                if (now - lastDecodeMs < 150L) return@setOnImageAvailableListener
                lastDecodeMs = now

                val plane = image.planes[0]
                val w = image.width
                val h = image.height
                val rowStride = plane.rowStride
                val buf = plane.buffer
                val yData = ByteArray(w * h)
                if (rowStride == w) {
                    buf.get(yData, 0, w * h)
                } else {
                    val rowBuf = ByteArray(rowStride)
                    for (r in 0 until h) {
                        val toRead = minOf(rowStride, buf.remaining())
                        buf.get(rowBuf, 0, toRead)
                        System.arraycopy(rowBuf, 0, yData, r * w, w)
                    }
                }
                val source = PlanarYUVLuminanceSource(yData, w, h, 0, 0, w, h, false)
                val bitmap = BinaryBitmap(HybridBinarizer(source))
                val decoded = runCatching { qrReader.decodeWithState(bitmap).text }.getOrNull()
                qrReader.reset()
                if (decoded != null) {
                    val parsed = PeerSyncDefaults.parsePeerQrUri(decoded)
                    if (parsed != null && found.compareAndSet(false, true)) {
                        mainHandler.post { onScanned(parsed.first, parsed.second) }
                    }
                }
            } finally {
                image.close()
            }
        }, handler)

        surfaceTexture.setDefaultBufferSize(1280, 720)
        val preview = Surface(surfaceTexture)
        previewSurface = preview

        runCatching {
            manager.openCamera(
                cameraId,
                object : CameraDevice.StateCallback() {
                    override fun onOpened(camera: CameraDevice) {
                        cameraDevice = camera
                        runCatching {
                            val req = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                                addTarget(preview)
                                addTarget(reader.surface)
                            }
                            @Suppress("DEPRECATION")
                            camera.createCaptureSession(
                                listOf(preview, reader.surface),
                                object : CameraCaptureSession.StateCallback() {
                                    override fun onConfigured(session: CameraCaptureSession) {
                                        captureSession = session
                                        runCatching { session.setRepeatingRequest(req.build(), null, handler) }
                                    }

                                    override fun onConfigureFailed(session: CameraCaptureSession) {
                                        mainHandler.post { onError("相机预览启动失败") }
                                    }
                                },
                                handler,
                            )
                        }.onFailure {
                            mainHandler.post { onError("无法开启相机预览") }
                        }
                    }

                    override fun onDisconnected(camera: CameraDevice) {
                        camera.close()
                        cameraDevice = null
                    }

                    override fun onError(camera: CameraDevice, error: Int) {
                        camera.close()
                        cameraDevice = null
                        mainHandler.post { onError("相机启动失败，请重试或手动输入地址") }
                    }
                },
                handler,
            )
        }.onFailure {
            mainHandler.post { onError("无法打开摄像头，请检查相机权限") }
        }
    }

    fun release() {
        runCatching { captureSession?.close() }
        captureSession = null
        runCatching { cameraDevice?.close() }
        cameraDevice = null
        runCatching { imageReader?.close() }
        imageReader = null
        runCatching { previewSurface?.release() }
        previewSurface = null
        runCatching { bgThread?.quitSafely() }
        bgThread = null
        bgHandler = null
    }
}
