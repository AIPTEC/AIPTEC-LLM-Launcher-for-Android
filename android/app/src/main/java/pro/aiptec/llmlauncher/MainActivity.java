package pro.aiptec.llmlauncher;

import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;

/**
 * Экранная клавиатура (IME) и edge-to-edge.
 *
 * На Android 15+ (targetSdk 35) edge-to-edge включён принудительно, и
 * android:windowSoftInputMode="adjustResize" больше не ужимает окно под
 * клавиатурой. Штатный обработчик Capacitor (adjustMarginsForEdgeToEdge)
 * учитывает только systemBars/displayCutout, а IME игнорирует — поэтому
 * композер оставался под клавиатурой.
 *
 * Здесь ставим свой обработчик инсетов на WebView (перекрывая капситоровский):
 * нижний отступ = max(системные панели, клавиатура). WebView физически
 * ужимается над клавиатурой, а высота клавиатуры в CSS-px уходит в JS
 * (window.__kbNative), чтобы поле ввода знало, что клавиатура открыта.
 */
public class MainActivity extends BridgeActivity {

    private int lastKbCss = -1;

    /** JS-мост для версии приложения (window.AiptecApp.version()). */
    public static class AppInfo {
        @JavascriptInterface
        public String version() {
            return BuildConfig.VERSION_NAME;
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        // Версия приложения для экранов «О приложении» и сайдбара
        webView.addJavascriptInterface(new AppInfo(), "AiptecApp");
        final float density = getResources().getDisplayMetrics().density;

        ViewCompat.setOnApplyWindowInsetsListener(webView, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());

            ViewGroup.MarginLayoutParams mlp = (ViewGroup.MarginLayoutParams) v.getLayoutParams();
            mlp.leftMargin = bars.left;
            mlp.rightMargin = bars.right;
            mlp.topMargin = bars.top;
            mlp.bottomMargin = Math.max(bars.bottom, ime.bottom);
            v.setLayoutParams(mlp);

            int kbPx = Math.max(0, ime.bottom - bars.bottom);
            int kbCss = Math.round(kbPx / density);
            if (kbCss != lastKbCss) {
                lastKbCss = kbCss;
                final int report = kbCss;
                webView.post(() -> webView.evaluateJavascript(
                    "window.__kbNative && window.__kbNative(" + report + ");", null));
            }
            // Детям инсеты не передаём (как и штатный обработчик Capacitor)
            return WindowInsetsCompat.CONSUMED;
        });
    }
}
