package com.hbut.mini.vaulttest;

import android.app.Activity;
import android.os.Bundle;
import android.os.SystemClock;
import android.security.keystore.KeyInfo;
import android.widget.TextView;
import com.hbut.mini.storage.AndroidVault;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;

/** Separate package with no permissions. Emits only stage numbers and timings. */
public final class VaultProbe extends Activity {
    private static native int check(android.content.Context context, int phase);

    private void checkBinding() throws Exception {
        String src = new String(new char[64]).replace('\0', 'a');
        String dst = new String(new char[64]).replace('\0', 'b');
        File root = new File(getNoBackupFilesDir(), "credential-v1");
        try {
            AndroidVault.write(this, src, new byte[] {4, 7, 9});
            if (!Arrays.equals(AndroidVault.read(this, src), new byte[] {4, 7, 9})) {
                throw new IllegalStateException();
            }
            try (FileInputStream in = new FileInputStream(new File(root, src));
                 FileOutputStream out = new FileOutputStream(new File(root, dst))) {
                byte[] buffer = new byte[64];
                for (int n; (n = in.read(buffer)) > 0;) out.write(buffer, 0, n);
            }
            try {
                AndroidVault.read(this, dst);
                throw new IllegalStateException();
            } catch (GeneralSecurityException expected) {
                // Swapping slots must fail authentication.
            }
        } finally {
            AndroidVault.remove(this, src);
            AndroidVault.remove(this, dst);
        }
    }

    @SuppressWarnings("deprecation")
    private static String providerReport() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey key = (SecretKey) store.getKey("mini-hbut.wrapping.v1", null);
        if (key == null || key.getEncoded() != null) throw new IllegalStateException();
        SecretKeyFactory factory = SecretKeyFactory.getInstance(key.getAlgorithm(), "AndroidKeyStore");
        KeyInfo info = (KeyInfo) factory.getKeySpec(key, KeyInfo.class);
        return info.isInsideSecureHardware() ? "Hardware reported" : "Software reported";
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        TextView text = new TextView(this);
        text.setTextSize(20);
        text.setPadding(36, 96, 24, 24);
        text.setText("Running local checks");
        setContentView(text);
        int phase = getIntent().getIntExtra("phase", 0);
        new Thread(() -> {
            int result = 90;
            String provider = "";
            long start = SystemClock.elapsedRealtime();
            try {
                System.loadLibrary("android_storage_probe");
                result = check(this, phase);
                if (result == 0) {
                    result = 91;
                    if (phase == 1) checkBinding();
                    result = 92;
                    provider = providerReport();
                    result = 0;
                }
            } catch (Exception | LinkageError ignored) {
                // Never expose JNI arguments or exceptions in logs or on screen.
            }
            String output = "Stage " + phase + (result == 0 ? " PASS" : " FAIL " + result)
                    + "\n" + (SystemClock.elapsedRealtime() - start) + " ms\n" + provider;
            runOnUiThread(() -> text.setText(output));
        }, "test-only-storage").start();
    }
}
