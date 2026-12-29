package com.mandaglobalvn.warblebox.audioio

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.util.Log
import java.io.File

/**
 * "Set as ringtone" (product.md §3.8): the M4A goes into the phone's shared Ringtones / Notifications / Alarms folder,
 * sub-folder "Warblebox", through MediaStore — no permission asked (Android 10+ lets an app add to and replace its OWN
 * media items), no WRITE_SETTINGS: the person picks it in Settings ([openSettings]). Same name again → our old file is
 * replaced. Android 9 and older would need the storage permission → [supported] is false there.
 */
class SoundSaver(private val context: Context) {
    val supported get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q

    fun save(src: File, kind: String, title: String) {
        if (!supported) throw EngineException("unsupported", "Android < 10")
        if (!src.isFile) throw EngineException("io", "missing file")
        val dir = when (kind) {
            "ringtone" -> Environment.DIRECTORY_RINGTONES
            "notification" -> Environment.DIRECTORY_NOTIFICATIONS
            "alarm" -> Environment.DIRECTORY_ALARMS
            else -> throw EngineException("io", "kind")
        }
        val rel = "$dir/$FOLDER/"
        val name = fileName(title)
        val cr = context.contentResolver
        val collection = MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        // Replace ours with the same name (only our own items are visible without a permission).
        runCatching {
            cr.query(collection, arrayOf(MediaStore.MediaColumns._ID),
                "${MediaStore.MediaColumns.RELATIVE_PATH}=? AND ${MediaStore.MediaColumns.DISPLAY_NAME}=?", arrayOf(rel, name), null)?.use { c ->
                while (c.moveToNext()) cr.delete(android.content.ContentUris.withAppendedId(collection, c.getLong(0)), null, null)
            }
        }
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.TITLE, title)
            put(MediaStore.MediaColumns.MIME_TYPE, "audio/mp4")
            put(MediaStore.MediaColumns.RELATIVE_PATH, rel)
            put(MediaStore.Audio.Media.IS_RINGTONE, kind == "ringtone")
            put(MediaStore.Audio.Media.IS_NOTIFICATION, kind == "notification")
            put(MediaStore.Audio.Media.IS_ALARM, kind == "alarm")
            put(MediaStore.Audio.Media.IS_MUSIC, false)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = cr.insert(collection, values) ?: throw EngineException("io", "insert failed")
        try {
            cr.openOutputStream(uri, "w")?.use { o -> src.inputStream().use { it.copyTo(o) } } ?: throw EngineException("io", "open failed")
            cr.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
            Log.i(TAG, "sound saved kind=$kind bytes=${src.length()}")
        } catch (e: Exception) {
            runCatching { cr.delete(uri, null, null) }
            throw if (e is EngineException) e else EngineException("io", "write ${e.javaClass.simpleName}")
        }
    }

    fun openSettings() {
        val i = Intent(Settings.ACTION_SOUND_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(i) }.onFailure {
            runCatching { context.startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }

    companion object {
        private const val TAG = "WarbleAudioIo"
        const val FOLDER = "Warblebox"

        /** Title → a safe file name ending in .m4a (characters file systems refuse → '_'; at most 60 chars). */
        fun fileName(title: String): String {
            val clean = title.trim().replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trim('.', ' ').take(60)
            return (clean.ifEmpty { "Warblebox" }) + ".m4a"
        }
    }
}
