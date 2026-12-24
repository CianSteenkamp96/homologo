package io.github.ciansteenkamp96.homologo;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.net.URLConnection;

/**
 * Downloads a new version of this app and hands it to Android to install over this one.
 * Android refuses anything that is not signed with the same key, and keeps the app's data.
 */
@CapacitorPlugin(name = "Updater")
public class Updater extends Plugin {

    private static final String RESULT = "io.github.ciansteenkamp96.homologo.INSTALL_RESULT";
    private volatile PluginCall waiting; // the call that Android's answer belongs to
    private volatile boolean busy;

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            answer(intent);
        }
    };

    @Override
    public void load() {
        ContextCompat.registerReceiver(getContext(), receiver, new IntentFilter(RESULT), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    protected void handleOnDestroy() {
        getContext().unregisterReceiver(receiver);
    }

    /**
     * Installs the APK at { url }. Sends "progress" events with { percent }. When it works, Android
     * closes the app, so the call never resolves. Error codes: ALLOW (the person has to let this app
     * install updates first), CANCELLED, DOWNLOAD, INSTALL.
     */
    @PluginMethod
    public void install(PluginCall call) {
        if (allowed()) {
            download(call);
            return;
        }
        Uri app = Uri.parse("package:" + getContext().getPackageName());
        startActivityForResult(call, new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, app), "asked");
    }

    @ActivityCallback
    private void asked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (allowed()) download(call);
        else call.reject("Not allowed to install updates", "ALLOW");
    }

    private boolean allowed() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private synchronized void download(PluginCall call) {
        if (busy) {
            call.reject("Already downloading", "CANCELLED");
            return;
        }
        busy = true;
        new Thread(() -> {
            PackageInstaller installer = getContext().getPackageManager().getPackageInstaller();
            int id = -1;
            try {
                for (PackageInstaller.SessionInfo old : installer.getMySessions()) drop(installer, old.getSessionId());
                PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(getContext().getPackageName());
                // The person just tapped Update; where Android agrees, it does not ask again.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                }
                id = installer.createSession(params);
                try (PackageInstaller.Session session = installer.openSession(id)) {
                    fetch(call.getString("url", ""), session);
                    waiting = call;
                    Intent result = new Intent(RESULT).setPackage(getContext().getPackageName());
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
                    session.commit(PendingIntent.getBroadcast(getContext(), id, result, flags).getIntentSender());
                }
            } catch (IOException | RuntimeException e) {
                waiting = null;
                if (id >= 0) drop(installer, id);
                call.reject("The download did not work", "DOWNLOAD", e);
            } finally {
                busy = false;
            }
        }).start();
    }

    private void fetch(String url, PackageInstaller.Session session) throws IOException {
        URLConnection connection = new URL(url).openConnection();
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(30_000);
        try (InputStream in = connection.getInputStream(); OutputStream out = session.openWrite("app", 0, -1)) {
            long size = connection.getContentLength();
            long done = 0;
            int shown = -1;
            byte[] part = new byte[65536];
            for (int n; (n = in.read(part)) > 0; ) {
                out.write(part, 0, n);
                done += n;
                int percent = size > 0 ? (int) (100 * done / size) : 0;
                if (percent != shown) notifyListeners("progress", new JSObject().put("percent", shown = percent));
            }
            if (size > 0 && done != size) throw new IOException("Only " + done + " of " + size + " bytes arrived");
            session.fsync(out);
        }
    }

    private static void drop(PackageInstaller installer, int id) {
        try {
            installer.abandonSession(id);
        } catch (RuntimeException e) {
            // it is already gone
        }
    }

    @SuppressWarnings("deprecation")
    private void answer(Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent question = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (question != null) getActivity().startActivity(question);
            return;
        }
        PluginCall call = waiting;
        waiting = null;
        if (call == null) return;
        if (status == PackageInstaller.STATUS_SUCCESS) call.resolve();
        else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) call.reject("Cancelled", "CANCELLED");
        else call.reject("Android could not install it: " + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE), "INSTALL");
    }
}
