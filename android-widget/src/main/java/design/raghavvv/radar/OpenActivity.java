package design.raghavvv.radar;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.PowerManager;

/** The Radar app icon: wakes the widget up (refresh + background job), asks once for background refresh, then closes. */
public class OpenActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        sendBroadcast(new Intent(this, RadarWidget.class).setAction(RadarWidget.REFRESH));
        SyncJob.schedule(this);
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
            startActivity(new Intent(this, BatteryActivity.class));
        }
        finish();
    }
}
