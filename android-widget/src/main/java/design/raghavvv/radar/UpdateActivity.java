package design.raghavvv.radar;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Downloads the newer build and hands it to Android's installer: one tap on Update, then Android's own Update. */
public class UpdateActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (!getPackageManager().canRequestPackageInstalls()) {
            // Android asks once whether Radar may install its own updates.
            Toast.makeText(this, "Allow Radar to install updates, then tap Update again", Toast.LENGTH_LONG).show();
            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            finish();
            return;
        }
        String url = RadarWidget.prefs(this).getString("update", null);
        if (url == null) { finish(); return; }
        Toast.makeText(this, "Downloading the new Radar widget", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            try {
                File dir = new File(getCacheDir(), "updates");
                dir.mkdirs();
                File apk = new File(dir, "radar-widget.apk");
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(true);
                c.setConnectTimeout(15000);
                c.setReadTimeout(30000);
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                Uri uri = FileProvider.getUriForFile(this, "design.raghavvv.radar.files", apk);
                Intent install = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                runOnUiThread(() -> { startActivity(install); finish(); });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    Toast.makeText(this, "Couldn't download the update. Try again in a bit.", Toast.LENGTH_LONG).show();
                    finish();
                });
            }
        }).start();
    }
}
