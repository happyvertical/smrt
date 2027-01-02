package invalid.smrt.browser;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Button;
import android.widget.LinearLayout;

/** Offline provider stand-in for an otherwise empty emulator. No network permissions. */
public class Return extends Activity {
    @Override
    public void onCreate(Bundle saved) {
        super.onCreate(saved);
        Uri request = getIntent().getData();
        if (request == null || !"https".equals(request.getScheme()) ||
                !"proof.invalid".equals(request.getAuthority())) {
            finish();
            return;
        }
        boolean nativeAuth = "/authorize".equals(request.getPath());
        String target = "https://proof.invalid/" + (nativeAuth ? "native" : "hosted");
        if ((!nativeAuth && !"/provider".equals(request.getPath())) ||
                !target.equals(request.getQueryParameter("redirect_uri"))) {
            finish();
            return;
        }
        String code = nativeAuth ? request.getQueryParameter("code_challenge") : "test";
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(20, 250, 20, 20);
        for (String action : new String[] {"Accept", "Deny"}) {
            Button button = new Button(this);
            button.setText((nativeAuth ? "Native " : "Hosted ") + action);
            button.setOnClickListener(view -> {
                Uri.Builder callback = Uri.parse(target).buildUpon()
                        .appendQueryParameter("state", request.getQueryParameter("state"));
                if ("Deny".equals(action)) callback.appendQueryParameter("error", "access_denied");
                else callback.appendQueryParameter("code", code);
                startActivity(new Intent(Intent.ACTION_VIEW, callback.build())
                        .setPackage("invalid.smrt.capture")
                        .addCategory(Intent.CATEGORY_BROWSABLE)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            });
            layout.addView(button);
        }
        setContentView(layout);
    }
}
