package io.github.ciansteenkamp96.homologo;

import android.accounts.Account;
import android.app.Activity;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

/**
 * Asks Google for access to this app's own hidden folder in Drive, and nothing else.
 * Google recognises the app by its package name and signing key, so there is no secret here.
 */
@CapacitorPlugin(name = "DriveAuth")
public class DriveAuth extends Plugin {

    private static final String SCOPE = "https://www.googleapis.com/auth/drive.appdata";
    private ActivityResultLauncher<IntentSenderRequest> screen;
    private PluginCall waiting;

    @Override
    public void load() {
        screen = bridge.registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), (result) -> {
            PluginCall call = waiting;
            waiting = null;
            if (call == null) return;
            if (result.getResultCode() != Activity.RESULT_OK) {
                call.reject("Sign-in cancelled", "TAP");
                return;
            }
            try {
                finish(call, Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(result.getData()));
            } catch (ApiException e) {
                call.reject("Google sign-in failed (" + e.getStatusCode() + ")", "FAILED", e);
            }
        });
    }

    /** Resolves to { token }. Google's screen only opens when interactive is true; otherwise code TAP means it is needed. */
    @PluginMethod
    public void authorize(PluginCall call) {
        boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        String email = call.getString("email");
        AuthorizationRequest.Builder request = AuthorizationRequest.builder().setRequestedScopes(Collections.singletonList(new Scope(SCOPE)));
        if (email != null && !email.isEmpty()) request.setAccount(new Account(email, "com.google"));
        else request.setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT); // a new sign-in always asks which account
        Identity.getAuthorizationClient(getActivity())
            .authorize(request.build())
            .addOnSuccessListener((result) -> {
                if (!result.hasResolution() || result.getPendingIntent() == null) {
                    finish(call, result);
                } else if (!interactive) {
                    call.reject("Tap to continue", "TAP");
                } else if (waiting != null) {
                    call.reject("Sign-in is already open", "TAP");
                } else {
                    waiting = call;
                    screen.launch(new IntentSenderRequest.Builder(result.getPendingIntent().getIntentSender()).build());
                }
            })
            .addOnFailureListener((e) -> {
                String code = e instanceof ApiException ? " (" + ((ApiException) e).getStatusCode() + ")" : "";
                call.reject("Google sign-in failed" + code, "FAILED", e);
            });
    }

    /** Forget a token that no longer works, so that the next authorize() gets a new one. */
    @PluginMethod
    public void clearToken(PluginCall call) {
        Identity.getAuthorizationClient(getActivity())
            .clearToken(ClearTokenRequest.builder().setToken(call.getString("token", "")).build())
            .addOnCompleteListener((task) -> call.resolve());
    }

    private void finish(PluginCall call, AuthorizationResult result) {
        if (result.getAccessToken() == null) {
            call.reject("Google gave no access", "TAP");
            return;
        }
        call.resolve(new JSObject().put("token", result.getAccessToken()));
    }
}
