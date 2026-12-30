package com.happyvertical.smrt.capacitor.app;

import androidx.core.content.FileProvider;

/** Dedicated FileProvider subclass so this plugin never collides with the host app's provider. */
public final class SmrtDeviceFileProvider extends FileProvider {}
