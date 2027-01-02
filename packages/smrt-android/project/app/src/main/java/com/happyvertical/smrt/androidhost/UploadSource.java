package com.happyvertical.smrt.androidhost;

import java.io.IOException;
import java.io.InputStream;

/** Private, immutable media addressed by opaque IDs. */
interface UploadSource {
    final class Metadata {
        final long size;
        final Long modifiedAt;

        Metadata(long size, Long modifiedAt) {
            this.size = size;
            this.modifiedAt = modifiedAt;
        }
    }

    Metadata metadata(String id);
    InputStream open(String id) throws IOException;
}
