package za.co.floravillas.app;

import android.graphics.Bitmap;
import android.graphics.Rect;

import com.google.android.gms.tasks.Task;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Finds text in a photo, on the phone itself. The website decides which number is the reading. */
final class MeterReader {
    private final TextRecognizer recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);

    /** Each line of text with its height, as a percentage of the photo's height. */
    Task<String> read(Bitmap photo) {
        return recognizer.process(InputImage.fromBitmap(photo, 0)).continueWith(task -> toJson(task.getResult(), photo.getHeight()));
    }

    private static String toJson(Text text, int photoHeight) throws JSONException {
        JSONArray lines = new JSONArray();
        for (Text.TextBlock block : text.getTextBlocks()) {
            for (Text.Line line : block.getLines()) {
                Rect box = line.getBoundingBox();
                lines.put(new JSONObject().put("text", line.getText()).put("height", box == null ? 0 : 100.0 * box.height() / photoHeight));
            }
        }
        return new JSONObject().put("lines", lines).toString();
    }

    void close() {
        recognizer.close();
    }
}
