//! Raindrop.io bookmarks: the user's personal API token (a "test token" from
//! app.raindrop.io/settings/integrations) is kept in the system keychain, and API calls are made
//! natively so the token never sits in the web view's storage.

use std::time::Duration;

fn keychain() -> Option<keyring::Entry> {
    keyring::Entry::new("com.notewell.desktop", "raindrop").ok()
}

fn read_token() -> Option<String> {
    keychain()?.get_password().ok().filter(|t| !t.trim().is_empty())
}

#[tauri::command]
pub fn raindrop_connected() -> bool {
    read_token().is_some()
}

/// Saves the token (or removes it when `token` is None / empty).
#[tauri::command]
pub fn raindrop_set_token(token: Option<String>) -> Result<(), String> {
    let k = keychain().ok_or("The system keychain isn't available")?;
    match token.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) {
        Some(t) => k.set_password(&t).map_err(|e| e.to_string()),
        None => match k.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        },
    }
}

#[derive(serde::Serialize)]
pub struct RaindropResponse {
    status: u16,
    body: String,
}

/// One call to https://api.raindrop.io/rest/v1/<path>. `method` is GET, PUT or DELETE.
#[tauri::command]
pub async fn raindrop_request(method: String, path: String, body: Option<String>) -> Result<RaindropResponse, String> {
    let token = read_token().ok_or("not connected")?;
    if path.contains("://") || path.starts_with('/') {
        return Err("bad path".into());
    }
    let url = format!("https://api.raindrop.io/rest/v1/{path}");
    // One client for the whole session: it keeps the connection open between calls (reading all
    // links is ~40 calls in a row; a new connection for each one sometimes failed halfway).
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    let client = match CLIENT.get() {
        Some(c) => c.clone(),
        None => {
            let c = reqwest::Client::builder()
                .timeout(Duration::from_secs(30))
                .build()
                .map_err(|e| e.to_string())?;
            CLIENT.get_or_init(|| c).clone()
        }
    };
    let req = match method.as_str() {
        "GET" => client.get(&url),
        "PUT" => client
            .put(&url)
            .header("Content-Type", "application/json")
            .body(body.unwrap_or_else(|| "{}".into())),
        // Only used to create a collection (POST collection with {"title": ...}).
        "POST" => client
            .post(&url)
            .header("Content-Type", "application/json")
            .body(body.unwrap_or_else(|| "{}".into())),
        // Only used to remove tags (DELETE tags with {"tags": [...]}).
        "DELETE" => client
            .delete(&url)
            .header("Content-Type", "application/json")
            .body(body.unwrap_or_else(|| "{}".into())),
        _ => return Err(format!("unsupported method {method}")),
    };
    let resp = req.bearer_auth(token).send().await.map_err(|e| format!("offline: {e}"))?;
    let status = resp.status().as_u16();
    let body = resp.text().await.map_err(|e| format!("offline: {e}"))?;
    Ok(RaindropResponse { status, body })
}
