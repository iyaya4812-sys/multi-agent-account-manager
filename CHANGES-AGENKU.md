# AgenKu — catatan fork

AgenKu adalah fork tidak resmi dari
[ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager)
oleh Fhan, berlisensi Apache-2.0 (lihat `LICENSE`). Nama dan ikon AgenKu
dipakai untuk membedakan fork ini dari rilis resmi upstream.

Perubahan fork ini dibanding upstream v0.8.0:

- Bahasa Indonesia lengkap untuk antarmuka dan pesan backend.
- Updater dan relay sinkronisasi upstream dinonaktifkan.
- Fallback TLS tidak aman pada subscription proxy dihapus; subscription
  `http://` publik ditolak.
- Node proxy hasil impor yang tidak dikenal atau `direct` diblokir
  (fail-closed) agar IP asli tidak bocor.
- Agen hasil impor sinkronisasi tidak dapat mengaktifkan kontrol komputer.
- Passphrase sinkronisasi minimum 12 karakter.
- Backup Android dimatikan dan cleartext dibatasi ke localhost.
- Identitas aplikasi `id.fhan.agenku`, nama AgenKu, ikon baru.
- Opsi CI `android_only` untuk build Android saja.
- UI mobile ala WhatsApp fokus Muse (0.8.3): tab Obrolan/Grup/Agen,
  chat pribadi + grup, admin grup, mention @semua, lampiran, pesan suara.
- VPN dalam aplikasi (0.8.4): impor konfigurasi WireGuard Proton VPN
  Free (.conf) di tab Saya; satu IP bersama untuk akun tanpa pool/proxy
  sendiri lewat endpoint WireGuard sing-box, fail-closed bila blokir
  aktif. Private key disimpan terpisah dan tidak ikut sinkronisasi.
- Tampilan mobile ditulis ulang dari nol (0.8.5) sebagai modul `src/agenku/`
  dengan CSS sendiri (`.ak2`), tanpa menambal layar upstream: daftar
  Obrolan/Grup/Agen, chat ala WhatsApp, composer mentok bawah, tombol
  "Dijawab: ..." per grup (Semua/Dia saja, Berurutan/Sekaligus/Bergantian),
  indikator mengetik + Stop (chat pribadi), Coba lagi, peran agen, nama agen
  bukan email, VPN di tab Saya, mode gelap. Obrolan ringan Muse menyala
  otomatis.
- 0.8.6: perbaikan dari uji di perangkat.
  VPN: tujuh perintah VPN didaftarkan di ACL Tauri (build.rs, capabilities,
  permissions) sehingga bagian VPN tampil; kegagalan memuat VPN kini
  ditampilkan, tidak lagi disembunyikan. Lampiran: menu Galeri/Kamera/Dokumen/
  Audio lewat pemilih file Android (perintah pick_local_attachment_files hanya
  untuk desktop). Chat pribadi membuka halaman Muse asli, bukan kotak chat
  ringan. Grup: mode Estafet (agen saling memanggil lewat @nama), jumlah
  sambungan 1-3, tombol "Serahkan ke", tanda Estafet n; grup baru memakai
  estafet secara bawaan.

Catatan keamanan: rahasia akun masih tersimpan plaintext di database
aplikasi. Gunakan akun cadangan terlebih dahulu dan jangan mengimpor
data sinkronisasi dari pihak yang tidak tepercaya.
