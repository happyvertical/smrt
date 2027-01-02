package com.happyvertical.smrt.android

import androidx.camera.core.ImageProxy
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.common.Barcode
import java.lang.reflect.Proxy
import org.junit.Assert.assertEquals
import org.junit.Test

class BarcodeTest {
    @Test fun closesEmptyAndLateFramesAndReleasesTheScannerOnce() {
        var frames = 0
        var closes = 0
        val frameType = ImageProxy::class.java
        val frame = Proxy.newProxyInstance(frameType.classLoader, arrayOf(frameType)) { _, method, _ ->
            when (method.name) {
                "getImage" -> null
                "close" -> frames++
                else -> error(method.name)
            }
        } as ImageProxy
        val type = BarcodeScanner::class.java
        val client = Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { _, method, _ ->
            check(method.name == "close")
            closes++
        } as BarcodeScanner
        val scanner = MlKitBarcodeScanner(client) { error("Unexpected result") }
        scanner.analyze(frame)
        scanner.close()
        scanner.close()
        scanner.analyze(frame)
        assertEquals(2, frames)
        assertEquals(1, closes)
        assertEquals(Barcode.FORMAT_EAN_13, MlKitBarcodeScanner.Format.EAN_13.code)
        assertEquals(Barcode.FORMAT_QR_CODE, MlKitBarcodeScanner.Format.QR_CODE.code)
    }
}
