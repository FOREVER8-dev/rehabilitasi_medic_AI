# Rehab Gerak — prototipe MediaPipe

Demo web responsif untuk mendeteksi kerangka seluruh tubuh, mengestimasi sudut angkat bahu, tekuk siku, dan tekuk lutut kiri/kanan, serta menghitung repetisi tekuk siku per lengan. Logika notebook dipindahkan ke JavaScript browser; notebook tidak perlu berjalan sebagai server. Inferensi berjalan di browser; video tidak diunggah oleh kode demo ini.

## Menjalankan

Kamera browser membutuhkan secure context (`localhost` atau HTTPS). Jangan membuka `index.html` langsung dengan `file://`.

1. Pastikan Python 3 terpasang.
2. Dari folder proyek jalankan `python -m http.server 8000 --bind 127.0.0.1`.
3. Buka `http://localhost:8000` di browser modern, tekan **Mulai kamera**, lalu izinkan akses kamera.

Di HP, halaman localhost komputer tidak otomatis dapat diakses. Untuk uji di HP gunakan HTTPS hosting/deployment atau server lokal di jaringan yang mendukung HTTPS. Aplikasi memantau kedua sisi tubuh tanpa pemilihan sisi manual. Setelah pembaruan, muat ulang paksa dengan Ctrl+F5 agar CSS/JavaScript lama dari cache tidak dipakai.

## Catatan prototipe

- Memakai MediaPipe Tasks Vision `1.0.1` (rilis terbaru saat pembaruan ini) dan Pose Landmarker Full untuk landmark dan koordinat pose 3D.
- Overlay menggambar landmark tubuh dari wajah hingga kaki. Sudut angkat bahu menggunakan pinggul-bahu-siku; sudut tekuk siku menggunakan bahu-siku-pergelangan; sudut lutut menggunakan pinggul-lutut-pergelangan kaki. Kamera perlu cukup jauh agar seluruh tubuh masuk bingkai.
- Repetisi demo dihitung saat siku bergerak dari hampir lurus (>150°) ke menekuk (<55°). Ambang ini hanya contoh teknis dan perlu disesuaikan dengan protokol fisioterapis.
- Sudut tetap ditampilkan sebagai estimasi saat keyakinan landmark rendah, tetapi hitungan repetisi hanya diperbarui bila keyakinan lebih memadai. Pastikan bahu, siku, dan pergelangan terlihat untuk kedua lengan.
- Sudut dari satu kamera adalah estimasi, dipengaruhi sudut pandang, oklusi, pencahayaan, dan posisi kamera; bukan pengukuran klinis atau diagnosis.
- Model dan library dimuat dari CDN, jadi koneksi internet diperlukan.
- Prototipe belum menyimpan data pasien, resep, riwayat, atau komentar dokter. Fitur tersebut memerlukan backend dan desain privasi/keamanan terpisah.

Notebook tutorial awal tetap tersedia sebagai `Media Pipe Pose Tutorial.ipynb`.
