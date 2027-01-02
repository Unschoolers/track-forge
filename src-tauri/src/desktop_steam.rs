//! Steam integration is compiled only into the Steam depot executable.
//! Authorization responses are signals, never proof of payment. The API must
//! independently validate the Steam ticket and settle/query every transaction.
#[tauri::command]
pub fn desktop_distribution() -> &'static str {
    if cfg!(feature = "steam-distribution") { "steam" } else { "portable" }
}

#[cfg(feature = "steam-distribution")]
mod native {
    use steamworks::{AuthTicket, Client, MicroTxnAuthorizationResponse, TicketForWebApiResponse};
    use std::collections::VecDeque;
    use std::sync::{mpsc, Arc, Mutex};
    use std::time::{Duration, Instant};

    const IDENTITY: &str = "wheeligans-billing";
    const TICKET_TIMEOUT: Duration = Duration::from_secs(10);
    const CALLBACK_INTERVAL: Duration = Duration::from_millis(50);
    const MAX_AUTHORIZATIONS: usize = 64;

    #[derive(Clone)]
    pub struct SteamRuntime {
        client: Option<Client>,
        ticket: Arc<Mutex<Option<AuthTicket>>>,
        authorizations: Arc<Mutex<VecDeque<(u64, bool)>>>,
    }

    impl SteamRuntime {
        pub fn initialize() -> Self {
            let client = Client::init().ok();
            let authorizations = Arc::new(Mutex::new(VecDeque::new()));
            if let Some(steam) = &client {
                let pump = steam.clone();
                let decisions = Arc::clone(&authorizations);
                let app_id = pump.utils().app_id();
                // Exactly one callback pump, independent of game rendering.
                std::thread::spawn(move || {
                    let _callback = pump.register_callback(move |event: MicroTxnAuthorizationResponse| {
                        if event.app_id != app_id { return; }
                        if let Ok(mut queue) = decisions.lock() {
                            queue.retain(|(order, _)| *order != event.order_id);
                            queue.push_back((event.order_id, event.authorized));
                            if queue.len() > MAX_AUTHORIZATIONS { queue.pop_front(); }
                        }
                    });
                    loop {
                        pump.run_callbacks();
                        std::thread::sleep(CALLBACK_INTERVAL);
                    }
                });
            }
            Self { client, ticket: Arc::new(Mutex::new(None)), authorizations }
        }

        pub fn ready(&self) -> bool {
            self.client.as_ref().is_some_and(|client| client.user().logged_on() && client.utils().is_overlay_enabled())
        }

        pub fn ticket(&self) -> Result<String, String> {
            let client = self.client.as_ref().filter(|_| self.ready()).ok_or("Steam Wallet is unavailable.")?;
            let mut current = self.ticket.lock().map_err(|_| "Steam ticket unavailable.")?;
            let user = client.user();
            if let Some(old) = current.take() { user.cancel_authentication_ticket(old); }
            let (sender, receiver) = mpsc::sync_channel(8);
            let _callback = client.register_callback(move |event: TicketForWebApiResponse| {
                let _ = sender.try_send(event);
            });
            let handle = user.authentication_session_ticket_for_webapi(IDENTITY);
            let result = wait_for_ticket(handle, receiver);
            if result.is_ok() { *current = Some(handle); }
            else { user.cancel_authentication_ticket(handle); }
            result
        }

        pub fn release_ticket(&self) -> Result<(), String> {
            let mut ticket = self.ticket.lock().map_err(|_| "Steam ticket unavailable.")?;
            if let (Some(client), Some(handle)) = (&self.client, ticket.take()) {
                client.user().cancel_authentication_ticket(handle);
            }
            Ok(())
        }

        pub fn authorization(&self, order_id: &str) -> Option<bool> {
            let order = order_id.parse::<u64>().ok()?;
            let queue = self.authorizations.lock().ok()?;
            queue.iter().find(|(id, _)| *id == order).map(|(_, approved)| *approved)
        }
    }

    fn wait_for_ticket(handle: AuthTicket, receiver: mpsc::Receiver<TicketForWebApiResponse>) -> Result<String, String> {
        let deadline = Instant::now() + TICKET_TIMEOUT;
        while let Ok(event) = receiver.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            if event.ticket_handle != handle { continue; }
            if event.result.is_err() { break; }
            let length = usize::try_from(event.ticket_len).map_err(|_| "Invalid Steam ticket.")?;
            return ticket_hex(&event.ticket, length).ok_or_else(|| "Invalid Steam ticket.".to_owned());
        }
        Err("Steam authentication timed out.".to_owned())
    }

    fn ticket_hex(bytes: &[u8], length: usize) -> Option<String> {
        use std::fmt::Write;
        if length == 0 || length > 2560 || length > bytes.len() { return None; }
        let mut encoded = String::with_capacity(length * 2);
        for byte in &bytes[..length] { write!(&mut encoded, "{byte:02x}").ok()?; }
        Some(encoded)
    }

    #[cfg(test)]
    mod tests {
        use super::ticket_hex;
        #[test]
        fn serializes_only_the_callback_ticket_bytes() {
            assert_eq!(ticket_hex(&[0, 15, 255, 99], 3).as_deref(), Some("000fff"));
            assert_eq!(ticket_hex(&[1], 0), None);
            assert_eq!(ticket_hex(&[1], 2), None);
            assert_eq!(ticket_hex(&[0; 2561], 2561), None);
        }
    }
}

#[cfg(feature = "steam-distribution")]
pub use native::SteamRuntime;

#[cfg(not(feature = "steam-distribution"))]
#[derive(Clone)]
pub struct SteamRuntime;

#[cfg(not(feature = "steam-distribution"))]
impl SteamRuntime {
    pub fn initialize() -> Self { Self }
    pub fn ready(&self) -> bool { false }
    pub fn ticket(&self) -> Result<String, String> { Err("Steam Wallet is unavailable.".to_owned()) }
    pub fn release_ticket(&self) -> Result<(), String> { Ok(()) }
    pub fn authorization(&self, _order_id: &str) -> Option<bool> { None }
}

#[tauri::command]
pub fn desktop_steam_ready(state: tauri::State<'_, SteamRuntime>) -> bool { state.ready() }

#[tauri::command]
pub async fn desktop_steam_ticket(state: tauri::State<'_, SteamRuntime>) -> Result<String, String> {
    let runtime = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.ticket()).await
        .map_err(|_| "Steam ticket unavailable.".to_owned())?
}

#[tauri::command]
pub async fn desktop_steam_release_ticket(state: tauri::State<'_, SteamRuntime>) -> Result<(), String> {
    let runtime = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.release_ticket()).await
        .map_err(|_| "Steam ticket unavailable.".to_owned())?
}

#[tauri::command]
pub fn desktop_steam_authorization(state: tauri::State<'_, SteamRuntime>, order_id: String) -> Option<bool> {
    state.authorization(&order_id)
}

#[cfg(test)]
mod tests {
    use super::desktop_distribution;
    #[test]
    fn channel_is_fixed_by_the_compiled_feature() {
        assert_eq!(desktop_distribution(), if cfg!(feature = "steam-distribution") { "steam" } else { "portable" });
    }
}
