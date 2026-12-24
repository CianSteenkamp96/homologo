package io.github.ciansteenkamp96.homologo;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DriveAuth.class);
        super.onCreate(savedInstanceState);
    }
}
