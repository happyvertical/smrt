package com.happyvertical.smrt.android

import android.content.Context
import android.content.pm.PackageManager
import androidx.annotation.MainThread
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage

/** Bind with ImageAnalysis.setAnalyzer(context.mainExecutor, scanner). Close on stop. */
@MainThread
class MlKitBarcodeScanner internal constructor(
    private var client: BarcodeScanner?,
    private val onScan: (Result<Scan>) -> Unit,
) : ImageAnalysis.Analyzer, AutoCloseable {
    enum class Format(internal val code: Int) {
        AZTEC(Barcode.FORMAT_AZTEC), CODABAR(Barcode.FORMAT_CODABAR), CODE_39(Barcode.FORMAT_CODE_39),
        CODE_93(Barcode.FORMAT_CODE_93), CODE_128(Barcode.FORMAT_CODE_128), DATA_MATRIX(Barcode.FORMAT_DATA_MATRIX),
        EAN_8(Barcode.FORMAT_EAN_8), EAN_13(Barcode.FORMAT_EAN_13), ITF(Barcode.FORMAT_ITF),
        PDF417(Barcode.FORMAT_PDF417), QR_CODE(Barcode.FORMAT_QR_CODE), UPC_A(Barcode.FORMAT_UPC_A),
        UPC_E(Barcode.FORMAT_UPC_E),
    }

    data class Scan(val value: String, val format: Format)

    companion object {
        fun isAvailable(context: Context): Boolean =
            context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
    }

    constructor(formats: Set<Format> = emptySet(), onScan: (Result<Scan>) -> Unit) : this(
        if (formats.isEmpty()) BarcodeScanning.getClient() else BarcodeScanning.getClient(
            BarcodeScannerOptions.Builder()
                .setBarcodeFormats(formats.first().code, *formats.drop(1).map { it.code }.toIntArray())
                .build(),
        ),
        onScan,
    )

    @androidx.annotation.OptIn(ExperimentalGetImage::class)
    override fun analyze(frame: ImageProxy) {
        val active = client
        if (active == null) return frame.close()
        try {
            val image = frame.image ?: return frame.close()
            active.process(InputImage.fromMediaImage(image, frame.imageInfo.rotationDegrees))
                .addOnCompleteListener { task ->
                    try {
                        if (client !== active || task.isCanceled) return@addOnCompleteListener
                        task.exception?.let { return@addOnCompleteListener onScan(Result.failure(it)) }
                        task.result.firstNotNullOfOrNull { barcode ->
                            val raw = barcode.rawValue?.takeIf { it.isNotBlank() } ?: return@firstNotNullOfOrNull null
                            Format.entries.find { it.code == barcode.format }?.let { Scan(raw, it) }
                        }?.let { onScan(Result.success(it)) }
                    } finally {
                        frame.close()
                    }
                }
        } catch (error: RuntimeException) {
            frame.close()
            onScan(Result.failure(error))
        }
    }

    override fun close() {
        val previous = client
        client = null
        previous?.close()
    }
}
