package za.co.floravillas.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import android.webkit.WebView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.util.Set;

/** Lets our own pages read the digits in a meter photo. */
final class Extras {
    private final MeterReader reader = new MeterReader();

    void attach(WebView web, Set<String> origins) {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "FloraScan", origins, (view, message, origin, mainFrame, reply) -> scan(message.getData(), reply));
        }
    }

    private void scan(String base64, JavaScriptReplyProxy reply) {
        Bitmap image = null;
        try {
            byte[] bytes = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
            image = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (IllegalArgumentException ignored) {
            // Not a photo: the page gets the same answer as for a photo without text.
        }
        if (image == null) {
            reply.postMessage("{\"lines\":[]}");
            return;
        }
        reader.read(image).addOnCompleteListener(task -> reply.postMessage(task.isSuccessful() ? task.getResult() : "{\"lines\":[]}"));
    }

    void close() {
        reader.close();
    }
}
