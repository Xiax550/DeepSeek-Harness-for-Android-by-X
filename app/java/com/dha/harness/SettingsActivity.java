package com.dha.harness;

import android.app.Activity;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * The one settings screen of the app.
 *
 * <p>It exists because the harness page cannot do native things: starting the sandbox,
 * importing a rootfs, recovering a broken harness, installing an update, reading the log.
 * The screen reuses {@link Panel}, which stays a plain view tree, and gives it a real
 * title bar — the old slide-in drawer is gone so there is exactly one place for settings.
 */
public final class SettingsActivity extends Activity {

    private Panel panel;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        MainActivity owner = MainActivity.current();
        if (owner == null) {
            Toast.makeText(this, "DHA 主界面还没准备好，请先打开 DHA", Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        int bg = getResources().getColor(R.color.console_background);
        int text = getResources().getColor(R.color.console_text);
        int muted = getResources().getColor(R.color.console_muted);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(bg);
        root.setFitsSystemWindows(true);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(6), dp(8), dp(16), dp(8));

        TextView back = new TextView(this);
        back.setText("‹");
        back.setTextSize(26);
        back.setGravity(Gravity.CENTER);
        back.setTextColor(text);
        back.setPadding(dp(10), 0, dp(10), dp(2));
        back.setOnClickListener(v -> finish());
        bar.addView(back, new LinearLayout.LayoutParams(dp(44), dp(44)));

        LinearLayout titles = new LinearLayout(this);
        titles.setOrientation(LinearLayout.VERTICAL);
        TextView title = new TextView(this);
        title.setText("设置");
        title.setTextSize(20);
        title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        title.setTextColor(text);
        titles.addView(title);
        TextView sub = new TextView(this);
        sub.setText("DHA 2.0 · " + BuildInfo.APP_VERSION);
        sub.setTextSize(11);
        sub.setTextColor(muted);
        titles.addView(sub);
        bar.addView(titles, new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView close = new TextView(this);
        close.setText("完成");
        close.setTextSize(14);
        close.setTextColor(getResources().getColor(R.color.console_accent));
        close.setPadding(dp(10), dp(8), dp(10), dp(8));
        close.setOnClickListener(v -> finish());
        bar.addView(close);

        root.addView(bar);

        panel = new Panel(this, owner);
        root.addView(panel.view, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        setContentView(root);

        applyInsets(bar);
        applyBar();

        panel.refresh();
    }

    @Override
    protected void onResume() {
        super.onResume();
        MainActivity.attachPanel(panel);
        BallService.suspend(this);
        if (panel != null) panel.refresh();
    }

    @Override
    protected void onPause() {
        MainActivity.detachPanel(panel);
        super.onPause();
        BallService.resume(this);
    }

    @Override
    protected void onDestroy() {
        MainActivity.detachPanel(panel);
        super.onDestroy();
    }

    /** Keep the title bar clear of the status bar without hard-coding a height. */
    private void applyInsets(View bar) {
        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.M) return;
        bar.setOnApplyWindowInsetsListener((v, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.statusBars());
                v.setPadding(dp(6), dp(8) + bars.top, dp(16), dp(8));
            } else {
                v.setPadding(dp(6), dp(8) + insets.getSystemWindowInsetTop(), dp(16), dp(8));
            }
            return insets;
        });
    }

    private void applyBar() {
        getWindow().setStatusBarColor(getResources().getColor(R.color.console_background));
        getWindow().setNavigationBarColor(getResources().getColor(R.color.console_background));
        View decor = getWindow().getDecorView();
        int flags = decor.getSystemUiVisibility();
        boolean dark = (getResources().getConfiguration().uiMode
                & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
            flags = dark ? (flags & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)
                    : (flags | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        }
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            flags = dark ? (flags & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR)
                    : (flags | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        decor.setSystemUiVisibility(flags);
    }

    private int dp(float value) {
        return (int) android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_DIP,
                value, getResources().getDisplayMetrics());
    }
}
