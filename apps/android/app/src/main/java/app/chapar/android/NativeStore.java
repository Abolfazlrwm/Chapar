// Copyright (c) 2026 Abolfazlrwm
package app.chapar.android;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Accounts and settings the background service needs while the web client is closed. */
final class NativeStore {
    private static final String FILE = "chapar-native";
    private static final String ACCOUNTS = "accounts";
    private static final String BACKGROUND = "background";
    private static final String CURSOR = "cursor:";

    /** A signed-in account as reported by the web client. */
    static final class Account {
        final String id;
        final String username;
        final String token;
        final String apiBase;

        Account(String id, String username, String token, String apiBase) {
            this.id = id;
            this.username = username;
            this.token = token;
            this.apiBase = apiBase.endsWith("/") ? apiBase.substring(0, apiBase.length() - 1) : apiBase;
        }

        String key() {
            return id + "|" + token + "|" + apiBase;
        }
    }

    private NativeStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    /** Replaces the account list; accepts the JSON array written by the web client. */
    static void saveAccounts(Context context, String json) {
        List<Account> parsed = parse(json);
        JSONArray clean = new JSONArray();
        for (Account account : parsed) {
            try {
                clean.put(new JSONObject()
                        .put("id", account.id)
                        .put("username", account.username)
                        .put("token", account.token)
                        .put("api_base", account.apiBase));
            } catch (JSONException ignored) {
                // Values are plain strings.
            }
        }
        prefs(context).edit().putString(ACCOUNTS, clean.toString()).apply();
    }

    static List<Account> accounts(Context context) {
        return parse(prefs(context).getString(ACCOUNTS, "[]"));
    }

    /** Forgets an account whose session the server revoked. */
    static synchronized void removeAccount(Context context, String id) {
        JSONArray kept = new JSONArray();
        for (Account account : accounts(context)) {
            if (account.id.equals(id)) {
                continue;
            }
            try {
                kept.put(new JSONObject()
                        .put("id", account.id)
                        .put("username", account.username)
                        .put("token", account.token)
                        .put("api_base", account.apiBase));
            } catch (JSONException ignored) {
                // Values are plain strings.
            }
        }
        prefs(context).edit().putString(ACCOUNTS, kept.toString()).remove(CURSOR + id).apply();
    }

    private static List<Account> parse(String json) {
        List<Account> list = new ArrayList<>();
        try {
            JSONArray array = new JSONArray(json == null ? "[]" : json);
            for (int i = 0; i < array.length(); i++) {
                JSONObject item = array.getJSONObject(i);
                String id = item.optString("id", "");
                String token = item.optString("token", "");
                String apiBase = item.optString("api_base", "");
                if (id.isEmpty() || token.isEmpty() || !apiBase.startsWith("http")) {
                    continue;
                }
                list.add(new Account(id, item.optString("username", ""), token, apiBase));
            }
        } catch (JSONException ignored) {
            // Treat malformed input as no accounts.
        }
        return list;
    }

    static boolean backgroundEnabled(Context context) {
        return prefs(context).getBoolean(BACKGROUND, true);
    }

    static void setBackgroundEnabled(Context context, boolean enabled) {
        prefs(context).edit().putBoolean(BACKGROUND, enabled).apply();
    }

    /** Last live-event sequence handled for an account, or -1 when unknown. */
    static long cursor(Context context, String accountId) {
        return prefs(context).getLong(CURSOR + accountId, -1);
    }

    static void setCursor(Context context, String accountId, long seq) {
        prefs(context).edit().putLong(CURSOR + accountId, seq).apply();
    }

    static void clearCursor(Context context, String accountId) {
        prefs(context).edit().remove(CURSOR + accountId).apply();
    }
}
