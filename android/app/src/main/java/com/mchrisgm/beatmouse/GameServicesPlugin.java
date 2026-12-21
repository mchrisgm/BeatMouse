package com.mchrisgm.beatmouse;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.games.PlayGames;
import com.google.android.gms.games.PlayGamesSdk;

// Google Play Games: sign-in, one leaderboard and achievements. JS name "GameServices", same as on iPhone.
@CapacitorPlugin(name = "GameServices")
public class GameServicesPlugin extends Plugin {

    // The project id from the Play Console goes in res/values/strings.xml; "0" means not set up yet.
    private boolean configured() {
        return !"0".equals(getContext().getString(R.string.game_services_project_id));
    }

    @Override
    public void load() {
        if (configured()) PlayGamesSdk.initialize(getContext());
    }

    @PluginMethod
    public void signIn(PluginCall call) {
        if (!configured()) { call.reject("Play Games is not set up"); return; }
        PlayGames.getGamesSignInClient(getActivity()).isAuthenticated().addOnCompleteListener(check -> {
            if (check.isSuccessful() && check.getResult().isAuthenticated()) { resolveSignedIn(call, true); return; }
            PlayGames.getGamesSignInClient(getActivity()).signIn().addOnCompleteListener(signIn ->
                resolveSignedIn(call, signIn.isSuccessful() && signIn.getResult().isAuthenticated()));
        });
    }

    private void resolveSignedIn(PluginCall call, boolean signedIn) {
        JSObject result = new JSObject();
        result.put("signedIn", signedIn);
        call.resolve(result);
    }

    @PluginMethod
    public void submitScore(PluginCall call) {
        String id = call.getString("leaderboardId");
        Integer score = call.getInt("score");
        if (!configured() || id == null || score == null) { call.reject("Play Games is not set up"); return; }
        PlayGames.getLeaderboardsClient(getActivity()).submitScore(id, score);
        call.resolve();
    }

    @PluginMethod
    public void unlockAchievement(PluginCall call) {
        String id = call.getString("achievementId");
        if (!configured() || id == null) { call.reject("Play Games is not set up"); return; }
        PlayGames.getAchievementsClient(getActivity()).unlock(id);
        call.resolve();
    }

    @PluginMethod
    public void showLeaderboards(PluginCall call) {
        if (!configured()) { call.reject("Play Games is not set up"); return; }
        PlayGames.getLeaderboardsClient(getActivity()).getAllLeaderboardsIntent()
            .addOnSuccessListener(intent -> { getActivity().startActivityForResult(intent, 9004); call.resolve(); })
            .addOnFailureListener(e -> call.reject(e.getMessage()));
    }
}
