package com.dha.harness.overlaytest;

import android.app.Activity;
import android.os.Bundle;
import android.widget.TextView;

public final class OverlayTestActivity extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        TextView text = new TextView(this);
        text.setPadding(32, 48, 32, 32);
        text.setText("DHA Overlay Verification\n\nTemporary test component. Tests are launched from ADB instrumentation. This component can be uninstalled after testing.");
        setContentView(text);
    }
}
