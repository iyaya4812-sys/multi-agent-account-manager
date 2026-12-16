//! Metode SessionManager untuk VPN dalam aplikasi (WireGuard Proton).
//! Konfigurasi disimpan terpisah (lihat wireguard_vpn.rs), tidak ikut
//! snapshot/sync. Runtime sing-box mobile disinkronkan lewat
//! `sync_singbox_runtime`.

use super::*;
use crate::wireguard_vpn::{self, VpnProfile, VpnStateSummary, VpnStore};

impl SessionManager {
  async fn vpn_app_data_dir(&self) -> PathBuf {
    self.inner.lock().await.app_data_dir.clone()
  }

  pub async fn get_vpn_state(&self) -> VpnStateSummary {
    let dir = self.vpn_app_data_dir().await;
    let store = wireguard_vpn::load_store(&dir);
    wireguard_vpn::summary(&store)
  }

  /// Impor konfigurasi .conf WireGuard (dari file atau tempel teks).
  /// Nama kosong = ditebak dari komentar/nama file.
  pub async fn import_vpn_config(
    &self,
    app: &AppHandle,
    name: Option<&str>,
    file_name: Option<&str>,
    text: &str,
  ) -> Result<VpnStateSummary, String> {
    let config = wireguard_vpn::parse_wireguard_conf(text)?;
    let dir = self.vpn_app_data_dir().await;
    let mut store = wireguard_vpn::load_store(&dir);
    let display_name = name
      .map(str::trim)
      .filter(|n| !n.is_empty())
      .map(|n| n.chars().take(60).collect::<String>())
      .unwrap_or_else(|| wireguard_vpn::guess_profile_name(text, file_name));
    // Konfigurasi yang sama (endpoint + public key sama) diganti, bukan
    // diduplikat, supaya impor ulang file Proton tidak menumpuk chip.
    let same = store.profiles.iter().position(|p| {
      p.config.peers.first().map(|peer| {
        (
          peer.endpoint_host.clone(),
          peer.endpoint_port,
          peer.public_key.clone(),
        )
      }) == config.peers.first().map(|peer| {
        (
          peer.endpoint_host.clone(),
          peer.endpoint_port,
          peer.public_key.clone(),
        )
      })
    });
    let id = match same {
      Some(idx) => {
        store.profiles[idx].name = display_name;
        store.profiles[idx].config = config;
        store.profiles[idx].id.clone()
      }
      None => {
        let id = Uuid::new_v4().to_string();
        store.profiles.push(VpnProfile {
          id: id.clone(),
          name: display_name,
          config,
        });
        id
      }
    };
    store.selected_id = Some(id);
    wireguard_vpn::save_store(&dir, &store)?;
    if store.enabled {
      self.apply_vpn_runtime(app, &store).await;
    }
    Ok(wireguard_vpn::summary(&store))
  }

  pub async fn set_vpn_enabled(
    &self,
    app: &AppHandle,
    enabled: bool,
  ) -> Result<VpnStateSummary, String> {
    let dir = self.vpn_app_data_dir().await;
    let mut store = wireguard_vpn::load_store(&dir);
    if enabled && store.selected_profile().is_none() {
      return Err(
        "Belum ada konfigurasi VPN. Impor dulu file .conf WireGuard dari Proton.".to_string(),
      );
    }
    store.enabled = enabled;
    wireguard_vpn::save_store(&dir, &store)?;
    self.apply_vpn_runtime(app, &store).await;
    Ok(wireguard_vpn::summary(&store))
  }

  pub async fn set_vpn_kill_switch(
    &self,
    app: &AppHandle,
    kill_switch: bool,
  ) -> Result<VpnStateSummary, String> {
    let dir = self.vpn_app_data_dir().await;
    let mut store = wireguard_vpn::load_store(&dir);
    store.kill_switch = kill_switch;
    wireguard_vpn::save_store(&dir, &store)?;
    // Perbarui status runtime tanpa memulai ulang tunnel.
    if store.enabled {
      self.apply_vpn_runtime(app, &store).await;
    } else {
      wireguard_vpn::set_runtime_off(kill_switch);
    }
    Ok(wireguard_vpn::summary(&store))
  }

  pub async fn select_vpn_profile(
    &self,
    app: &AppHandle,
    profile_id: &str,
  ) -> Result<VpnStateSummary, String> {
    let dir = self.vpn_app_data_dir().await;
    let mut store = wireguard_vpn::load_store(&dir);
    if !store.profiles.iter().any(|p| p.id == profile_id) {
      return Err("Server VPN tidak ditemukan.".to_string());
    }
    store.selected_id = Some(profile_id.to_string());
    wireguard_vpn::save_store(&dir, &store)?;
    if store.enabled {
      self.apply_vpn_runtime(app, &store).await;
    }
    Ok(wireguard_vpn::summary(&store))
  }

  pub async fn rename_vpn_profile(
    &self,
    profile_id: &str,
    name: &str,
  ) -> Result<VpnStateSummary, String> {
    let clean: String = name.trim().chars().take(60).collect();
    if clean.is_empty() {
      return Err("Nama server tidak boleh kosong.".to_string());
    }
    let dir = self.vpn_app_data_dir().await;
    let mut store = wireguard_vpn::load_store(&dir);
    let Some(profile) = store.profiles.iter_mut().find(|p| p.id == profile_id) else {
      return Err("Server VPN tidak ditemukan.".to_string());
    };
    profile.name = clean;
    wireguard_vpn::save_store(&dir, &store)?;
    Ok(wireguard_vpn::summary(&store))
  }

  pub async fn delete_vpn_profile(
    &self,
    app: &AppHandle,
    profile_id: &str,
  ) -> Result<VpnStateSummary, String> {
    let dir = self.vpn_app_data_dir().await;
    let mut store = wireguard_vpn::load_store(&dir);
    let before = store.profiles.len();
    store.profiles.retain(|p| p.id != profile_id);
    if store.profiles.len() == before {
      return Err("Server VPN tidak ditemukan.".to_string());
    }
    if store.selected_id.as_deref() == Some(profile_id) {
      store.selected_id = store.profiles.first().map(|p| p.id.clone());
    }
    if store.profiles.is_empty() {
      store.enabled = false;
    }
    wireguard_vpn::save_store(&dir, &store)?;
    self.apply_vpn_runtime(app, &store).await;
    Ok(wireguard_vpn::summary(&store))
  }

  /// Terapkan status VPN ke runtime lewat sinkronisasi sing-box mobile
  /// (termasuk uji IP keluar nyata di sana). Gagal = status error,
  /// fail-closed bila blokir aktif, bukan pura-pura terhubung.
  pub(super) async fn apply_vpn_runtime(&self, app: &AppHandle, store: &VpnStore) {
    if !store.enabled || store.selected_profile().is_none() {
      wireguard_vpn::set_runtime_off(store.kill_switch);
    } else {
      wireguard_vpn::set_runtime_connecting(store.kill_switch);
    }
    if let Err(err) = self.sync_singbox_runtime(app).await {
      if store.enabled {
        wireguard_vpn::set_runtime_error(err);
      }
    }
  }
}
