package com.hbut.mini.storage;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import androidx.annotation.Keep;

import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Internal JNI adapter. Only ciphertext and the provider-generated IV go into
 * noBackupFilesDir. A process-wide lock also protects AtomicFile readers.
 */
@Keep
public final class AndroidVault {
    private AndroidVault() {}

    private static final String PROVIDER = "AndroidKeyStore";
    private static final String ALIAS = "mini-hbut.wrapping.v1";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int VERSION = 1;
    private static final int IV_SIZE = 12;
    private static final int TAG_SIZE = 16;
    private static final int MAX_VALUE = 512 * 1024;
    // AndroidKeyStore returns an opaque handle. No raw wrapping key is exported.
    private static SecretKey handle;

    private static File directory(Context context) throws IOException {
        File parent = context.getNoBackupFilesDir();
        if (parent == null) throw new IOException("Private storage unavailable");
        File dir = new File(parent, "credential-v1");
        if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) {
            throw new IOException("Cannot initialize private storage");
        }
        return dir;
    }

    private static AtomicFile entry(File dir, String slot) {
        if (slot == null || !slot.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("Invalid credential slot");
        }
        return new AtomicFile(new File(dir, slot));
    }

    private static SecretKey key(File dir, boolean create)
            throws GeneralSecurityException, IOException {
        if (handle != null) return handle;
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        Key existing = store.getKey(ALIAS, null);
        if (existing instanceof SecretKey) {
            handle = (SecretKey) existing;
            return handle;
        }
        // Missing or inaccessible material must not silently invalidate other accounts.
        String[] files = dir.list();
        if (!create || existing != null || store.containsAlias(ALIAS)
                || files == null || files.length != 0) {
            throw new GeneralSecurityException("Wrapping key unavailable");
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        generator.init(new KeyGenParameterSpec.Builder(
                ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build());
        handle = generator.generateKey();
        return handle;
    }

    private static byte[] binding(String slot) {
        return (ALIAS + "/" + slot).getBytes(StandardCharsets.US_ASCII);
    }

    @Keep
    public static synchronized void write(Context context, String slot, byte[] value)
            throws GeneralSecurityException, IOException {
        try {
            if (value.length > MAX_VALUE) throw new IOException("Credential too large");
            File dir = directory(context);
            AtomicFile file = entry(dir, slot);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, key(dir, true));
            cipher.updateAAD(binding(slot));
            byte[] encrypted = cipher.doFinal(value);
            byte[] iv = cipher.getIV();
            if (iv == null || iv.length != IV_SIZE) {
                throw new GeneralSecurityException("Unsupported IV size");
            }
            FileOutputStream stream = file.startWrite();
            try {
                stream.write(VERSION);
                stream.write(iv);
                stream.write(encrypted);
                stream.getFD().sync();
                file.finishWrite(stream);
            } catch (IOException | RuntimeException ex) {
                file.failWrite(stream);
                throw ex;
            }
        } finally {
            // Value is a temporary JNI byte array owned by this method.
            Arrays.fill(value, (byte) 0);
        }
    }

    @Keep
    public static synchronized byte[] read(Context context, String slot)
            throws GeneralSecurityException, IOException {
        File dir = directory(context);
        AtomicFile file = entry(dir, slot);
        FileInputStream input;
        try {
            input = file.openRead();
        } catch (FileNotFoundException ex) {
            if (file.getBaseFile().exists() || new File(dir, slot + ".bak").exists()) throw ex;
            return null;
        }
        try (DataInputStream data = new DataInputStream(input)) {
            long size = input.getChannel().size() - 1 - IV_SIZE;
            if (size < TAG_SIZE || size > MAX_VALUE + TAG_SIZE || data.read() != VERSION) {
                throw new IOException("Invalid credential format");
            }
            byte[] iv = new byte[IV_SIZE];
            byte[] ciphertext = new byte[(int) size];
            data.readFully(iv);
            data.readFully(ciphertext);
            if (data.read() != -1) throw new IOException("Unexpected credential length");
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key(dir, false), new GCMParameterSpec(128, iv));
            cipher.updateAAD(binding(slot));
            return cipher.doFinal(ciphertext);
        }
    }

    @Keep
    public static synchronized void remove(Context context, String slot) throws IOException {
        File dir = directory(context);
        AtomicFile file = entry(dir, slot);
        file.delete();
        if (file.getBaseFile().exists() || new File(dir, slot + ".bak").exists()) {
            throw new IOException("Credential deletion failed");
        }
    }
}
