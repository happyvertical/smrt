package com.happyvertical.smrt.capacitor.session;

import androidx.core.content.FileProvider;

/**
 * The plugin's own FileProvider class (#5908). A host usually declares
 * {@code androidx.core.content.FileProvider} itself, and Android refuses two
 * components with one class name, so this subclass gives the updater a
 * provider that merges beside it. Shares only {@code smrt-updates/} of the cache.
 */
public class SmrtSessionFileProvider extends FileProvider {}
