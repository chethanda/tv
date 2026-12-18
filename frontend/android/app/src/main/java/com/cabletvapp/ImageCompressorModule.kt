package com.cabletvapp

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.roundToInt

class ImageCompressorModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

  private val executor = Executors.newSingleThreadExecutor()

  override fun getName(): String = "ImageCompressor"

  @ReactMethod
  fun compressToLimit(uriString: String, maxBytes: Int, maxDimension: Int, promise: Promise) {
    executor.execute {
      try {
        val uri = Uri.parse(uriString)
        val resolver = reactContext.contentResolver

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { stream ->
          BitmapFactory.decodeStream(stream, null, bounds)
        } ?: throw IllegalArgumentException("Unable to open image URI")

        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
          throw IllegalArgumentException("Unable to decode image dimensions")
        }

        val targetMaxDim = if (maxDimension > 0) maxDimension else 1280
        var sampleSize = 1
        var w = bounds.outWidth
        var h = bounds.outHeight
        while (max(w, h) / sampleSize > targetMaxDim * 2) {
          sampleSize *= 2
        }

        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
        var bitmap = resolver.openInputStream(uri)?.use { stream ->
          BitmapFactory.decodeStream(stream, null, decodeOpts)
        } ?: throw IllegalStateException("Failed to decode image bitmap")

        // Apply EXIF orientation so rotated camera captures stay upright
        val rotationDeg = readExifRotation(uri)
        if (rotationDeg != 0f) {
          val matrix = Matrix().apply { postRotate(rotationDeg) }
          val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
          if (rotated !== bitmap) {
            bitmap.recycle()
            bitmap = rotated
          }
        }

        // Fit longest edge within targetMaxDim
        val longest = max(bitmap.width, bitmap.height)
        if (longest > targetMaxDim) {
          val scale = targetMaxDim.toFloat() / longest.toFloat()
          val nextW = max(1, (bitmap.width * scale).roundToInt())
          val nextH = max(1, (bitmap.height * scale).roundToInt())
          val scaled = Bitmap.createScaledBitmap(bitmap, nextW, nextH, true)
          if (scaled !== bitmap) {
            bitmap.recycle()
            bitmap = scaled
          }
        }

        val limit = if (maxBytes > 0) maxBytes else 950 * 1024
        val baos = ByteArrayOutputStream()
        var compressedBytes: ByteArray = ByteArray(0)

        // Step 1: Try decreasing JPEG quality; Step 2: downscale resolution if still > limit
        var attemptBitmap = bitmap
        outer@ for (resizePass in 0..3) {
          for (q in intArrayOf(82, 70, 58, 45, 35, 25)) {
            baos.reset()
            attemptBitmap.compress(Bitmap.CompressFormat.JPEG, q, baos)
            if (baos.size() <= limit) {
              compressedBytes = baos.toByteArray()
              break@outer
            }
          }
          if (resizePass < 3) {
            val nextW = max(320, (attemptBitmap.width * 0.75f).roundToInt())
            val nextH = max(320, (attemptBitmap.height * 0.75f).roundToInt())
            val smaller = Bitmap.createScaledBitmap(attemptBitmap, nextW, nextH, true)
            if (smaller !== attemptBitmap) {
              attemptBitmap.recycle()
              attemptBitmap = smaller
            }
          } else {
            compressedBytes = baos.toByteArray()
          }
        }

        val finalW = attemptBitmap.width
        val finalH = attemptBitmap.height
        attemptBitmap.recycle()

        val outFile = File(reactContext.cacheDir, "compressed_${UUID.randomUUID()}.jpg")
        FileOutputStream(outFile).use { fos ->
          fos.write(compressedBytes)
        }

        val result = Arguments.createMap().apply {
          putString("uri", Uri.fromFile(outFile).toString())
          putInt("sizeBytes", compressedBytes.size)
          putInt("width", finalW)
          putInt("height", finalH)
          putString("type", "image/jpeg")
          putString("name", outFile.name)
        }
        promise.resolve(result)
      } catch (e: Exception) {
        promise.reject("IMAGE_COMPRESS_FAILED", e.message ?: "Image compression failed", e)
      }
    }
  }

  private fun readExifRotation(uri: Uri): Float {
    return try {
      reactContext.contentResolver.openInputStream(uri)?.use { stream ->
        val exif = ExifInterface(stream)
        when (exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
          ExifInterface.ORIENTATION_ROTATE_90 -> 90f
          ExifInterface.ORIENTATION_ROTATE_180 -> 180f
          ExifInterface.ORIENTATION_ROTATE_270 -> 270f
          else -> 0f
        }
      } ?: 0f
    } catch (_: Exception) {
      0f
    }
  }
}
