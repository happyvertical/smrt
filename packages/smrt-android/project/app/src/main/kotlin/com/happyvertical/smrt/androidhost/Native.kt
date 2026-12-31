package com.happyvertical.smrt.androidhost

/** Loaded only in the server process. */
internal object Native {
    init {
        System.loadLibrary("node")
        System.loadLibrary("smrthost")
    }

    external fun syncFilesystem(path: String): Boolean

    external fun runNode(arguments: Array<String>, directory: String, log: String): Int
}
