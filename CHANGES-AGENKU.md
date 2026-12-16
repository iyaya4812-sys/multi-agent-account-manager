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

Catatan keamanan: rahasia akun masih tersimpan plaintext di database
aplikasi. Gunakan akun cadangan terlebih dahulu dan jangan mengimpor
data sinkronisasi dari pihak yang tidak tepercaya.
