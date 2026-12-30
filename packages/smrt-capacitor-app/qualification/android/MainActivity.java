package com.happyvertical.smrt.qualification;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.happyvertical.smrt.capacitor.app.SmrtSqlitePlugin;

public final class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle state) {
        registerPlugin(SmrtSqlitePlugin.class);
        registerPlugin(QualificationPlugin.class);
        super.onCreate(state);
    }
}
