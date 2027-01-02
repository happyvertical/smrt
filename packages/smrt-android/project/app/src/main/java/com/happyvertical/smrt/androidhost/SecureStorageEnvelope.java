package com.happyvertical.smrt.androidhost;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Pure AES-256-GCM envelope helper used by the native Android session store.
 * Format: {@code v1:<base64(12-byte IV)>:<base64(ciphertext + 128-bit GCM tag)>}.
 */
final class SecureStorageEnvelope {

    static final String TRANSFORMATION = "AES/GCM/NoPadding";
    static final int IV_BYTES = 12;
    static final int TAG_BITS = 128;
    private static final String VERSION_PREFIX = "v1:";

    private SecureStorageEnvelope() {}

    static String encrypt(SecretKey key, String label, String plaintext) throws GeneralSecurityException {
        if (key == null || !SecureStoragePolicy.isValidValue(plaintext)) {
            throw new IllegalArgumentException("Invalid encryption key or value.");
        }
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        // Do not supply a caller-generated IV: Android Keystore keys require
        // randomized encryption and reject caller-provided IVs on ENCRYPT_MODE.
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != IV_BYTES) {
            throw new GeneralSecurityException("Cipher did not generate a 12-byte GCM IV.");
        }
        cipher.updateAAD(label.getBytes(StandardCharsets.UTF_8));
        byte[] ciphertext = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
        Base64.Encoder encoder = Base64.getEncoder();
        return VERSION_PREFIX + encoder.encodeToString(iv) + ":" + encoder.encodeToString(ciphertext);
    }

    static String decrypt(SecretKey key, String label, String envelope) throws GeneralSecurityException {
        if (key == null || envelope == null || !envelope.startsWith(VERSION_PREFIX)) {
            throw new GeneralSecurityException("Unsupported secure storage envelope.");
        }
        String rest = envelope.substring(VERSION_PREFIX.length());
        int sep = rest.indexOf(':');
        if (sep <= 0 || sep == rest.length() - 1 || rest.indexOf(':', sep + 1) != -1) {
            throw new GeneralSecurityException("Malformed secure storage envelope.");
        }
        Base64.Decoder decoder = Base64.getDecoder();
        byte[] iv;
        byte[] ciphertext;
        try {
            iv = decoder.decode(rest.substring(0, sep));
            ciphertext = decoder.decode(rest.substring(sep + 1));
        } catch (IllegalArgumentException e) {
            throw new GeneralSecurityException("Corrupt base64 in secure storage envelope.", e);
        }
        if (iv.length != IV_BYTES || ciphertext.length < TAG_BITS / 8) {
            throw new GeneralSecurityException("Invalid IV or ciphertext length.");
        }
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
        cipher.updateAAD(label.getBytes(StandardCharsets.UTF_8));
        byte[] plaintext = cipher.doFinal(ciphertext);
        return new String(plaintext, StandardCharsets.UTF_8);
    }
}
