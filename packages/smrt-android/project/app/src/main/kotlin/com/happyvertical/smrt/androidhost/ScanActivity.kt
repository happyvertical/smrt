package com.happyvertical.smrt.androidhost

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.util.Log
import android.util.Size
import android.widget.FrameLayout
import androidx.camera.core.CameraSelector
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage

/**
 * Scans the pairing code. Pictures are read on this phone and not kept. It
 * runs in the main process, the only one ML Kit prepares.
 */
class ScanActivity : Activity(), LifecycleOwner {
    /** CameraX runs the camera while this is started. */
    private val registry = LifecycleRegistry(this)
    override val lifecycle: Lifecycle get() = registry
    private lateinit var preview: PreviewView
    private var scanner: BarcodeScanner? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        registry.currentState = Lifecycle.State.CREATED
        preview = PreviewView(this)
        val help = Views.text(this, getString(R.string.scan_help)).apply {
            setBackgroundColor(getColor(R.color.surface))
            val space = Views.dp(context, 16)
            setPadding(space, space, space, space)
        }
        val root = FrameLayout(this).apply {
            addView(preview)
            addView(help, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT))
        }
        setContentView(root)
        Views.keepClearOfSystemBars(window, root)
        when {
            !packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) -> giveUp()
            checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED -> start()
            state == null -> requestPermissions(arrayOf(Manifest.permission.CAMERA), REQUEST_CAMERA)
        }
    }

    override fun onRequestPermissionsResult(request: Int, names: Array<String>, results: IntArray) {
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) start() else giveUp()
    }

    override fun onStart() {
        super.onStart()
        registry.currentState = Lifecycle.State.RESUMED
    }

    override fun onStop() {
        registry.currentState = Lifecycle.State.CREATED
        super.onStop()
    }

    override fun onDestroy() {
        registry.currentState = Lifecycle.State.DESTROYED
        scanner?.close()
        scanner = null
        super.onDestroy()
    }

    private fun giveUp() {
        setResult(RESULT_NO_CAMERA)
        finish()
    }

    private fun start() {
        val options = BarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
        scanner = BarcodeScanning.getClient(options)
        val provider = ProcessCameraProvider.getInstance(this)
        provider.addListener(
            {
                if (isDestroyed) return@addListener
                runCatching {
                    val picture = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
                    // The code has about a hundred squares a side. The usual
                    // 640 by 480 leaves too few pixels for each.
                    val sharp = ResolutionSelector.Builder().setResolutionStrategy(
                        ResolutionStrategy(
                            Size(1920, 1080),
                            ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER,
                        ),
                    ).build()
                    val analysis = ImageAnalysis.Builder()
                        .setResolutionSelector(sharp)
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build()
                        .also { it.setAnalyzer(mainExecutor, ::read) }
                    val cameras = provider.get()
                    val camera = CameraSelector.DEFAULT_BACK_CAMERA.takeIf(cameras::hasCamera)
                        ?: CameraSelector.DEFAULT_FRONT_CAMERA
                    cameras.unbindAll()
                    cameras.bindToLifecycle(this, camera, picture, analysis)
                }.onFailure {
                    Log.w("SmrtScan", "the camera did not start", it)
                    giveUp()
                }
            },
            mainExecutor,
        )
    }

    @androidx.annotation.OptIn(ExperimentalGetImage::class)
    private fun read(frame: ImageProxy) {
        val image = frame.image
        val reader = scanner
        if (image == null || reader == null) return frame.close()
        reader.process(InputImage.fromMediaImage(image, frame.imageInfo.rotationDegrees))
            .addOnSuccessListener { found ->
                val code = found.firstNotNullOfOrNull { it.rawValue?.takeIf(ComputerPolicy::isCode) }
                if (code != null && !isFinishing) {
                    setResult(RESULT_OK, Intent().putExtra(EXTRA_CODE, code))
                    finish()
                }
            }
            .addOnCompleteListener { frame.close() }
    }

    internal companion object {
        private const val REQUEST_CAMERA = 1
        const val EXTRA_CODE = "code"
        const val RESULT_NO_CAMERA = RESULT_FIRST_USER
    }
}
