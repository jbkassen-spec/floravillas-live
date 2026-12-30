package za.co.floravillas.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.net.Uri;

import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import com.google.android.gms.tasks.Tasks;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.concurrent.TimeUnit;

@RunWith(AndroidJUnit4.class)
public class AppTest {
    @Test
    public void readsDigitsOnThePhone() throws Exception {
        Bitmap photo = Bitmap.createBitmap(1200, 900, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(photo);
        canvas.drawColor(Color.LTGRAY);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setTextSize(48);
        canvas.drawText("No. 04123456789", 200, 200, paint);
        paint.setTextSize(160);
        canvas.drawText("45210", 300, 500, paint);
        MeterReader reader = new MeterReader();
        String json = Tasks.await(reader.read(photo), 60, TimeUnit.SECONDS);
        reader.close();
        assertTrue(json, json.contains("45210"));
    }

    @Test
    public void opensAndStaysOpen() {
        try (ActivityScenario<MainActivity> app = ActivityScenario.launch(MainActivity.class)) {
            assertTrue(app.getState().isAtLeast(Lifecycle.State.STARTED));
            app.recreate();
            assertTrue(app.getState().isAtLeast(Lifecycle.State.STARTED));
        }
    }

    @Test
    public void onlyOurOwnSiteOpensInside() {
        String host = MainActivity.HOST;
        assertTrue(MainActivity.ours(Uri.parse("https://" + host + "/admin.html")));
        assertTrue(MainActivity.ours(Uri.parse("https://www." + host + "/")));
        for (String url : new String[]{"http://" + host + "/", "https://" + host + ".evil.com/", "https://evil.com/" + host, "https://" + host + ":8443/", "https://" + host + "@evil.com/", "tel:0112145200"}) {
            assertFalse(url, MainActivity.ours(Uri.parse(url)));
        }
    }
}
