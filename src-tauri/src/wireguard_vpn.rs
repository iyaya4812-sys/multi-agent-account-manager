//! VPN dalam aplikasi (gaya UC Browser): satu koneksi WireGuard bersama
//! untuk akun yang tidak punya pool/proxy sendiri.
//!
//! Sumber gratis: file konfigurasi WireGuard (.conf) Proton VPN Free yang
//! diunduh pengguna dari akun Proton gratisnya lalu diimpor ke sini.
//!
//! Keamanan:
//! - Private key disimpan di file terpisah di folder data aplikasi
//!   (`agenku-vpn.json`), TIDAK masuk snapshot frontend, TIDAK ikut
//!   sync/ekspor bundle, dan tidak pernah ditampilkan di UI/log.
//! - Status runtime global dipakai `resolve_account_effective_proxy`:
//!   VPN menyala + gagal + blokir aktif => error (fail-closed), tidak
//!   jatuh diam-diam ke IP asli.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use url::Url;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WireGuardPeer {
  pub public_key: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub preshared_key: Option<String>,
  pub endpoint_host: String,
  pub endpoint_port: u16,
  #[serde(default)]
  pub allowed_ips: Vec<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub persistent_keepalive: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WireGuardConfig {
  pub private_key: String,
  pub addresses: Vec<String>,
  #[serde(default)]
  pub dns: Vec<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub mtu: Option<u16>,
  pub peers: Vec<WireGuardPeer>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VpnProfile {
  pub id: String,
  pub name: String,
  pub config: WireGuardConfig,
}

fn default_true() -> bool {
  true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VpnStore {
  #[serde(default)]
  pub enabled: bool,
  #[serde(default = "default_true")]
  pub kill_switch: bool,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub selected_id: Option<String>,
  #[serde(default)]
  pub profiles: Vec<VpnProfile>,
}

impl Default for VpnStore {
  fn default() -> Self {
    Self {
      enabled: false,
      kill_switch: true,
      selected_id: None,
      profiles: Vec::new(),
    }
  }
}

impl VpnStore {
  pub fn selected_profile(&self) -> Option<&VpnProfile> {
    self
      .selected_id
      .as_deref()
      .and_then(|id| self.profiles.iter().find(|p| p.id == id))
      .or_else(|| self.profiles.first())
  }
}

/// Ringkasan aman untuk frontend: tanpa private key / preshared key.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VpnProfileSummary {
  pub id: String,
  pub name: String,
  pub endpoint: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VpnStateSummary {
  pub enabled: bool,
  pub kill_switch: bool,
  pub selected_id: Option<String>,
  pub profiles: Vec<VpnProfileSummary>,
  /// "off" | "connecting" | "connected" | "error"
  pub status: String,
  pub exit_ip: Option<String>,
  pub exit_location: Option<String>,
  pub error: Option<String>,
}

pub fn store_path(app_data_dir: &Path) -> PathBuf {
  app_data_dir.join("agenku-vpn.json")
}

pub fn load_store(app_data_dir: &Path) -> VpnStore {
  let path = store_path(app_data_dir);
  let Ok(raw) = std::fs::read_to_string(&path) else {
    return VpnStore::default();
  };
  serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_store(app_data_dir: &Path, store: &VpnStore) -> Result<(), String> {
  let path = store_path(app_data_dir);
  let raw = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
  let tmp = path.with_extension("json.tmp");
  std::fs::write(&tmp, raw).map_err(|e| format!("Gagal menyimpan konfigurasi VPN: {e}"))?;
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
  }
  std::fs::rename(&tmp, &path).map_err(|e| format!("Gagal menyimpan konfigurasi VPN: {e}"))
}

// ---------------------------------------------------------------------------
// Parser .conf WireGuard
// ---------------------------------------------------------------------------

fn validate_key(value: &str, label: &str) -> Result<String, String> {
  let v = value.trim();
  let decoded = BASE64
    .decode(v)
    .map_err(|_| format!("{label} bukan kunci WireGuard yang valid (base64)."))?;
  if decoded.len() != 32 {
    return Err(format!(
      "{label} tidak valid: kunci WireGuard harus 32 byte, terbaca {} byte.",
      decoded.len()
    ));
  }
  Ok(v.to_string())
}

fn validate_cidr(value: &str, label: &str) -> Result<String, String> {
  let v = value.trim();
  let (ip_part, prefix_part) = match v.split_once('/') {
    Some((ip, prefix)) => (ip.trim(), Some(prefix.trim())),
    None => (v, None),
  };
  let ip: IpAddr = ip_part
    .parse()
    .map_err(|_| format!("{label} tidak valid: \"{v}\" bukan alamat IP."))?;
  if let Some(prefix) = prefix_part {
    let p: u8 = prefix
      .parse()
      .map_err(|_| format!("{label} tidak valid: awalan \"/{prefix}\" bukan angka."))?;
    let max = if ip.is_ipv4() { 32 } else { 128 };
    if p > max {
      return Err(format!("{label} tidak valid: awalan /{p} melebihi /{max}."));
    }
    Ok(format!("{ip}/{p}"))
  } else if ip.is_ipv4() {
    Ok(format!("{ip}/32"))
  } else {
    Ok(format!("{ip}/128"))
  }
}

fn split_list(value: &str) -> Vec<String> {
  value
    .split(',')
    .map(|s| s.trim().to_string())
    .filter(|s| !s.is_empty())
    .collect()
}

fn parse_endpoint(value: &str) -> Result<(String, u16), String> {
  let v = value.trim();
  let (host, port) = if let Some(rest) = v.strip_prefix('[') {
    let (host, tail) = rest
      .split_once(']')
      .ok_or_else(|| format!("Endpoint tidak valid: \"{v}\"."))?;
    let port = tail
      .strip_prefix(':')
      .ok_or_else(|| format!("Endpoint tidak valid: \"{v}\" tidak punya port."))?;
    (host.to_string(), port.to_string())
  } else {
    let (host, port) = v
      .rsplit_once(':')
      .ok_or_else(|| format!("Endpoint tidak valid: \"{v}\" tidak punya port."))?;
    (host.trim().to_string(), port.trim().to_string())
  };
  if host.is_empty()
    || host.chars().any(|c| c.is_whitespace() || c == '/' || c == '@')
  {
    return Err(format!("Endpoint tidak valid: \"{v}\"."));
  }
  let port: u16 = port
    .parse()
    .map_err(|_| format!("Port endpoint tidak valid: \"{port}\"."))?;
  if port == 0 {
    return Err("Port endpoint tidak boleh 0.".to_string());
  }
  Ok((host, port))
}

/// Nama negara dari kode server Proton, mis. NL -> Belanda.
fn country_name_from_code(code: &str) -> Option<&'static str> {
  Some(match code.to_ascii_uppercase().as_str() {
    "NL" => "Belanda",
    "JP" => "Jepang",
    "US" => "Amerika Serikat",
    "RO" => "Rumania",
    "PL" => "Polandia",
    "CH" => "Swiss",
    "DE" => "Jerman",
    "FR" => "Prancis",
    "GB" | "UK" => "Inggris",
    "CA" => "Kanada",
    "SG" => "Singapura",
    "AU" => "Australia",
    "SE" => "Swedia",
    "NO" => "Norwegia",
    "ES" => "Spanyol",
    "IT" => "Italia",
    "MX" => "Meksiko",
    "BR" => "Brasil",
    "IN" => "India",
    "HK" => "Hong Kong",
    "KR" => "Korea Selatan",
    "TW" => "Taiwan",
    "ID" => "Indonesia",
    "MY" => "Malaysia",
    "TH" => "Thailand",
    "VN" => "Vietnam",
    "PH" => "Filipina",
    "NZ" => "Selandia Baru",
    "ZA" => "Afrika Selatan",
    "TR" => "Turki",
    "AE" => "Uni Emirat Arab",
    "IS" => "Islandia",
    "CZ" => "Ceko",
    "DK" => "Denmark",
    "FI" => "Finlandia",
    "AT" => "Austria",
    "BE" => "Belgia",
    "IE" => "Irlandia",
    "PT" => "Portugal",
    "GR" => "Yunani",
    "HU" => "Hungaria",
    "IL" => "Israel",
    "AR" => "Argentina",
    "CL" => "Chili",
    "CO" => "Kolombia",
    "PE" => "Peru",
    "EG" => "Mesir",
    "NG" => "Nigeria",
    "KE" => "Kenya",
    "UA" => "Ukraina",
    "BG" => "Bulgaria",
    "HR" => "Kroasia",
    "SK" => "Slowakia",
    "SI" => "Slovenia",
    "LT" => "Lituania",
    "LV" => "Latvia",
    "EE" => "Estonia",
    "LU" => "Luksemburg",
    "MT" => "Malta",
    "CY" => "Siprus",
    "AL" => "Albania",
    "RS" => "Serbia",
    "MD" => "Moldova",
    "GE" => "Georgia",
    "AM" => "Armenia",
    "KZ" => "Kazakhstan",
    "PK" => "Pakistan",
    "BD" => "Bangladesh",
    "LK" => "Sri Lanka",
    "NP" => "Nepal",
    "KH" => "Kamboja",
    "MM" => "Myanmar",
    "LA" => "Laos",
    "BN" => "Brunei",
    _ => return None,
  })
}

/// Tebak nama tampilan dari komentar file Proton ("# NL-FREE#12") atau
/// nama file ("wg-NL-FREE-12.conf"). Pengguna bisa mengganti nama nanti.
pub fn guess_profile_name(text: &str, file_name: Option<&str>) -> String {
  let mut candidates: Vec<String> = Vec::new();
  for line in text.lines().take(12) {
    let t = line.trim().trim_start_matches('#').trim();
    if !t.is_empty() {
      candidates.push(t.to_string());
    }
  }
  if let Some(name) = file_name {
    candidates.push(name.to_string());
  }
  for cand in &candidates {
    // Pola Proton: NL-FREE#12 / NL-FREE-12 / wg-NL-FREE-12
    let upper = cand.to_ascii_uppercase();
    for token in upper.split(|c: char| !c.is_ascii_alphanumeric()) {
      if token.len() == 2 {
        if let Some(country) = country_name_from_code(token) {
          // Pastikan token ini memang kode negara server, bukan kata acak:
          // harus diikuti penanda FREE atau angka server di kandidat yang sama.
          if upper.contains("FREE") || upper.chars().any(|c| c.is_ascii_digit()) {
            return country.to_string();
          }
        }
      }
    }
  }
  if let Some(name) = file_name {
    let stem = name
      .rsplit('/')
      .next()
      .unwrap_or(name)
      .trim_end_matches(".conf")
      .trim_end_matches(".txt")
      .trim();
    if !stem.is_empty() {
      return stem.to_string();
    }
  }
  "Server VPN".to_string()
}

/// Parse file .conf WireGuard. Mengembalikan konfigurasi tervalidasi.
/// Pesan error Bahasa Indonesia, tidak pernah memuat nilai kunci.
pub fn parse_wireguard_conf(text: &str) -> Result<WireGuardConfig, String> {
  if text.len() > 64 * 1024 {
    return Err("File konfigurasi terlalu besar (maksimal 64 KB).".to_string());
  }
  let mut section = String::new();
  let mut private_key: Option<String> = None;
  let mut addresses: Vec<String> = Vec::new();
  let mut dns: Vec<String> = Vec::new();
  let mut mtu: Option<u16> = None;
  let mut peers: Vec<WireGuardPeer> = Vec::new();
  let mut cur: Option<WireGuardPeer> = None;
  let mut saw_interface = false;

  let flush_peer = |cur: &mut Option<WireGuardPeer>, peers: &mut Vec<WireGuardPeer>| {
    if let Some(p) = cur.take() {
      peers.push(p);
    }
  };

  for raw_line in text.lines() {
    // Komentar: '#' atau ';' di awal baris, atau sesudah nilai.
    let mut line = raw_line.trim().to_string();
    if line.starts_with('#') || line.starts_with(';') {
      continue;
    }
    if let Some(idx) = line.find(" #") {
      line.truncate(idx);
    }
    let line = line.trim();
    if line.is_empty() {
      continue;
    }
    if line.starts_with('[') && line.ends_with(']') {
      flush_peer(&mut cur, &mut peers);
      section = line[1..line.len() - 1].trim().to_ascii_lowercase();
      if section == "interface" {
        saw_interface = true;
      } else if section == "peer" {
        cur = Some(WireGuardPeer {
          public_key: String::new(),
          preshared_key: None,
          endpoint_host: String::new(),
          endpoint_port: 0,
          allowed_ips: Vec::new(),
          persistent_keepalive: None,
        });
      } else {
        return Err(format!(
          "Bagian [{section}] tidak dikenal. File harus berisi [Interface] dan [Peer] WireGuard."
        ));
      }
      continue;
    }
    let Some((key_raw, value_raw)) = line.split_once('=') else {
      return Err(format!(
        "Baris konfigurasi tidak dikenal: \"{}\". Pastikan file .conf WireGuard dari Proton.",
        line.chars().take(60).collect::<String>()
      ));
    };
    let key = key_raw.trim().to_ascii_lowercase().replace([' ', '_'], "");
    let value = value_raw.trim();
    match section.as_str() {
      "interface" => match key.as_str() {
        "privatekey" => private_key = Some(validate_key(value, "PrivateKey")?),
        "address" => {
          for item in split_list(value) {
            addresses.push(validate_cidr(&item, "Address")?);
          }
        }
        "dns" => {
          for item in split_list(value) {
            // DNS bisa berupa IP; nama host juga diterima apa adanya.
            if item.parse::<IpAddr>().is_ok()
              || (!item.is_empty()
                && item
                  .chars()
                  .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-'))
            {
              dns.push(item);
            } else {
              return Err(format!("DNS tidak valid: \"{item}\"."));
            }
          }
        }
        "mtu" => {
          let v: u16 = value
            .parse()
            .map_err(|_| format!("MTU tidak valid: \"{value}\"."))?;
          if !(576..=9000).contains(&v) {
            return Err(format!("MTU {v} di luar rentang wajar (576–9000)."));
          }
          mtu = Some(v);
        }
        // ListenPort, Table, PreUp/PostUp dll diabaikan dengan sengaja:
        // skrip tidak pernah dijalankan.
        _ => {}
      },
      "peer" => {
        let Some(peer) = cur.as_mut() else {
          return Err("Bagian [Peer] tidak terbaca.".to_string());
        };
        match key.as_str() {
          "publickey" => peer.public_key = validate_key(value, "PublicKey")?,
          "presharedkey" => {
            peer.preshared_key = Some(validate_key(value, "PresharedKey")?)
          }
          "endpoint" => {
            let (host, port) = parse_endpoint(value)?;
            peer.endpoint_host = host;
            peer.endpoint_port = port;
          }
          "allowedips" => {
            for item in split_list(value) {
              peer.allowed_ips.push(validate_cidr(&item, "AllowedIPs")?);
            }
          }
          "persistentkeepalive" => {
            let v: u16 = value
              .parse()
              .map_err(|_| format!("PersistentKeepalive tidak valid: \"{value}\"."))?;
            if v > 0 {
              peer.persistent_keepalive = Some(v);
            }
          }
          _ => {}
        }
      }
      _ => {
        return Err(
          "File tidak punya bagian [Interface]/[Peer]. Pastikan ini file .conf WireGuard dari Proton."
            .to_string(),
        );
      }
    }
  }
  flush_peer(&mut cur, &mut peers);

  if !saw_interface {
    return Err("Konfigurasi tidak lengkap: bagian [Interface] tidak ditemukan.".to_string());
  }
  let private_key = private_key
    .ok_or_else(|| "Konfigurasi tidak lengkap: PrivateKey tidak ditemukan di [Interface].".to_string())?;
  if addresses.is_empty() {
    return Err("Konfigurasi tidak lengkap: Address tidak ditemukan di [Interface].".to_string());
  }
  if peers.is_empty() {
    return Err("Konfigurasi tidak lengkap: bagian [Peer] tidak ditemukan.".to_string());
  }
  let peer_count = peers.len();
  for (i, peer) in peers.iter_mut().enumerate() {
    let label = if peer_count > 1 {
      format!("Peer {}", i + 1)
    } else {
      "Peer".to_string()
    };
    if peer.public_key.is_empty() {
      return Err(format!("Konfigurasi tidak lengkap: PublicKey {label} tidak ditemukan."));
    }
    if peer.endpoint_host.is_empty() || peer.endpoint_port == 0 {
      return Err(format!("Konfigurasi tidak lengkap: Endpoint {label} tidak ditemukan."));
    }
    if peer.allowed_ips.is_empty() {
      peer.allowed_ips = vec!["0.0.0.0/0".to_string(), "::/0".to_string()];
    }
  }
  Ok(WireGuardConfig {
    private_key,
    addresses,
    dns,
    mtu,
    peers,
  })
}

/// Endpoint sing-box 1.12 untuk konfigurasi ini (tag "agenku-vpn").
/// Route rule inbound lokal diarahkan ke tag ini oleh pembangun config.
pub fn singbox_endpoint_json(config: &WireGuardConfig) -> serde_json::Value {
  let peers: Vec<serde_json::Value> = config
    .peers
    .iter()
    .map(|p| {
      let mut peer = serde_json::json!({
        "address": p.endpoint_host,
        "port": p.endpoint_port,
        "public_key": p.public_key,
        "allowed_ips": p.allowed_ips,
      });
      if let Some(psk) = &p.preshared_key {
        peer["pre_shared_key"] = serde_json::json!(psk);
      }
      if let Some(keepalive) = p.persistent_keepalive {
        peer["persistent_keepalive_interval"] = serde_json::json!(keepalive);
      }
      peer
    })
    .collect();
  let mut endpoint = serde_json::json!({
    "type": "wireguard",
    "tag": "agenku-vpn",
    "system": false,
    "address": config.addresses,
    "private_key": config.private_key,
    "peers": peers,
  });
  if let Some(mtu) = config.mtu {
    endpoint["mtu"] = serde_json::json!(mtu);
  }
  endpoint
}

// ---------------------------------------------------------------------------
// Status runtime global (dipakai resolusi proxy akun)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VpnRuntimeStatus {
  Off,
  Connecting,
  Connected,
  Error(String),
}

#[derive(Debug, Clone)]
struct RuntimeState {
  enabled: bool,
  kill_switch: bool,
  status: VpnRuntimeStatus,
  local_proxy: Option<Url>,
  exit_ip: Option<String>,
  exit_location: Option<String>,
}

impl Default for RuntimeState {
  fn default() -> Self {
    Self {
      enabled: false,
      kill_switch: true,
      status: VpnRuntimeStatus::Off,
      local_proxy: None,
      exit_ip: None,
      exit_location: None,
    }
  }
}

static RUNTIME: Mutex<RuntimeState> = Mutex::new(RuntimeState {
  enabled: false,
  kill_switch: true,
  status: VpnRuntimeStatus::Off,
  local_proxy: None,
  exit_ip: None,
  exit_location: None,
});

pub fn set_runtime_off(kill_switch: bool) {
  if let Ok(mut s) = RUNTIME.lock() {
    *s = RuntimeState {
      enabled: false,
      kill_switch,
      ..RuntimeState::default()
    };
  }
}

pub fn set_runtime_connecting(kill_switch: bool) {
  if let Ok(mut s) = RUNTIME.lock() {
    s.enabled = true;
    s.kill_switch = kill_switch;
    s.status = VpnRuntimeStatus::Connecting;
    s.local_proxy = None;
    s.exit_ip = None;
    s.exit_location = None;
  }
}

pub fn set_runtime_connected(local_proxy: Url, exit_ip: Option<String>, exit_location: Option<String>) {
  if let Ok(mut s) = RUNTIME.lock() {
    s.enabled = true;
    s.status = VpnRuntimeStatus::Connected;
    s.local_proxy = Some(local_proxy);
    s.exit_ip = exit_ip;
    s.exit_location = exit_location;
  }
}

pub fn set_runtime_error(message: String) {
  if let Ok(mut s) = RUNTIME.lock() {
    s.enabled = true;
    s.status = VpnRuntimeStatus::Error(message);
    s.local_proxy = None;
    s.exit_ip = None;
    s.exit_location = None;
  }
}

/// Proxy efektif untuk akun tanpa pool/proxy sendiri.
/// - VPN mati: Ok(None) = jaringan sistem.
/// - VPN menyala + terhubung: Ok(Some(proxy lokal sing-box)).
/// - VPN menyala + belum/gagal terhubung: blokir aktif => Err
///   (fail-closed); blokir mati => Ok(None) jatuh ke IP asli.
pub fn effective_proxy_for_account() -> Result<Option<Url>, String> {
  let s = RUNTIME
    .lock()
    .map_err(|_| "Status VPN tidak terbaca, permintaan diblokir demi keamanan.".to_string())?;
  if !s.enabled {
    return Ok(None);
  }
  match &s.status {
    VpnRuntimeStatus::Connected => match &s.local_proxy {
      Some(url) => Ok(Some(url.clone())),
      None => {
        if s.kill_switch {
          Err("VPN menyala tetapi jalur lokalnya tidak tersedia. Permintaan diblokir agar IP asli tidak bocor.".to_string())
        } else {
          Ok(None)
        }
      }
    },
    VpnRuntimeStatus::Connecting => {
      if s.kill_switch {
        Err("VPN sedang menghubungkan. Permintaan diblokir sementara agar IP asli tidak bocor.".to_string())
      } else {
        Ok(None)
      }
    }
    VpnRuntimeStatus::Error(message) => {
      if s.kill_switch {
        Err(format!(
          "VPN gagal terhubung ({message}). Permintaan diblokir agar IP asli tidak bocor."
        ))
      } else {
        Ok(None)
      }
    }
    VpnRuntimeStatus::Off => Ok(None),
  }
}

pub fn runtime_status() -> VpnRuntimeStatus {
  RUNTIME
    .lock()
    .map(|s| s.status.clone())
    .unwrap_or_else(|_| VpnRuntimeStatus::Error("Status VPN tidak terbaca.".to_string()))
}

pub fn summary(store: &VpnStore) -> VpnStateSummary {
  let (status, exit_ip, exit_location, error) = match RUNTIME.lock() {
    Ok(s) => {
      let (status, error) = match &s.status {
        VpnRuntimeStatus::Off => ("off".to_string(), None),
        VpnRuntimeStatus::Connecting => ("connecting".to_string(), None),
        VpnRuntimeStatus::Connected => ("connected".to_string(), None),
        VpnRuntimeStatus::Error(m) => ("error".to_string(), Some(m.clone())),
      };
      (status, s.exit_ip.clone(), s.exit_location.clone(), error)
    }
    Err(_) => ("error".to_string(), None, None, Some("Status VPN tidak terbaca.".to_string())),
  };
  VpnStateSummary {
    enabled: store.enabled,
    kill_switch: store.kill_switch,
    selected_id: store
      .selected_profile()
      .map(|p| p.id.clone())
      .or_else(|| store.selected_id.clone()),
    profiles: store
      .profiles
      .iter()
      .map(|p| VpnProfileSummary {
        id: p.id.clone(),
        name: p.name.clone(),
        endpoint: p
          .config
          .peers
          .first()
          .map(|peer| format!("{}:{}", peer.endpoint_host, peer.endpoint_port))
          .unwrap_or_default(),
      })
      .collect(),
    status,
    exit_ip,
    exit_location,
    error,
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  // Kunci dummy 32 byte base64, bukan kunci asli.
  const DUMMY_KEY: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  const DUMMY_KEY2: &str = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=";

  fn proton_sample() -> String {
    format!(
      "# NL-FREE#12\n[Interface]\nPrivateKey = {DUMMY_KEY}\nAddress = 10.2.0.2/32\nDNS = 10.2.0.1\n\n[Peer]\nPublicKey = {DUMMY_KEY2}\nAllowedIPs = 0.0.0.0/0, ::/0\nEndpoint = nl-free-12.protonvpn.net:51820\nPersistentKeepalive = 25\n"
    )
  }

  #[test]
  fn parse_proton_conf() {
    let cfg = parse_wireguard_conf(&proton_sample()).expect("parse ok");
    assert_eq!(cfg.addresses, vec!["10.2.0.2/32"]);
    assert_eq!(cfg.dns, vec!["10.2.0.1"]);
    assert_eq!(cfg.peers.len(), 1);
    assert_eq!(cfg.peers[0].endpoint_host, "nl-free-12.protonvpn.net");
    assert_eq!(cfg.peers[0].endpoint_port, 51820);
    assert_eq!(cfg.peers[0].persistent_keepalive, Some(25));
    assert_eq!(
      guess_profile_name(&proton_sample(), Some("wg-NL-FREE-12.conf")),
      "Belanda"
    );
  }

  #[test]
  fn parse_rejects_incomplete() {
    assert!(parse_wireguard_conf("[Interface]\nAddress = 10.0.0.2/32\n").is_err());
    assert!(parse_wireguard_conf("bukan konfigurasi").is_err());
    let bad_key = proton_sample().replace(DUMMY_KEY, "pendek");
    assert!(parse_wireguard_conf(&bad_key).is_err());
    let no_endpoint = proton_sample().replace("Endpoint = nl-free-12.protonvpn.net:51820\n", "");
    assert!(parse_wireguard_conf(&no_endpoint).is_err());
  }

  #[test]
  fn endpoint_json_shape() {
    let cfg = parse_wireguard_conf(&proton_sample()).unwrap();
    let ep = singbox_endpoint_json(&cfg);
    assert_eq!(ep["type"], "wireguard");
    assert_eq!(ep["tag"], "agenku-vpn");
    assert_eq!(ep["system"], false);
    assert_eq!(ep["peers"][0]["port"], 51820);
    assert_eq!(ep["peers"][0]["persistent_keepalive_interval"], 25);
  }

  #[test]
  fn runtime_fail_closed() {
    set_runtime_off(true);
    assert_eq!(effective_proxy_for_account().unwrap(), None);
    set_runtime_connecting(true);
    assert!(effective_proxy_for_account().is_err());
    set_runtime_error("uji".to_string());
    assert!(effective_proxy_for_account().is_err());
    // Blokir mati: jatuh ke IP asli.
    set_runtime_connecting(false);
    set_runtime_error("uji".to_string());
    assert_eq!(effective_proxy_for_account().unwrap(), None);
    set_runtime_off(true);
  }
}
