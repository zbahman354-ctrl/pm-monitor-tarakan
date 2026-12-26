# PM Monitor — Gateway Tarakan (SNT GW05 & SNL TRK)

Aplikasi web dashboard monitoring Preventive Maintenance (PM) untuk unit **SNT (GW05)** dan **SNL (TRK / SNL5)** — **100% online di GitHub Pages + GitHub Actions**, tanpa server lokalhost.

Fitur utama:
- **Tambah, Edit & Hapus Jadwal PM langsung di website** (otomatis menghitung Week & Bulan, masuk KPI, Kalender, History, dan antrean WA).
- **Notifikasi WhatsApp Multi-Nomor (minimal 4 nomor/unit, bisa ditambah tak terbatas)** dengan popup Broadcast WA agar kirim ke banyak PIC tidak terblokir popup blocker browser.
- **Auto-Kirim WhatsApp Terjadwal 24/7 via GitHub Actions** — otomatis mengirim reminder jadwal jatuh tempo/overdue (digest harian) dan **notif jadwal baru** ke seluruh 4+ nomor penerima tanpa server lokal.

---

## Cara Upload & Aktifkan di GitHub Pages

1. Buat repository baru di GitHub (misalnya `pm-monitor-tarakan`).
2. Upload seluruh file proyek ke branch `main` (disarankan pakai **GitHub Desktop** atau **Git CLI** agar folder `.github/workflows/` ikut ter-upload).
3. Aktifkan **GitHub Pages**: **Settings → Pages → Source: GitHub Actions**.
4. Aktifkan izin **GitHub Actions**: **Settings → Actions → General → Workflow permissions: Read and write permissions**.
5. Buka tab **Actions** → jalankan **Deploy GitHub Pages** (dan **Sync SharePoint & Update Pages** untuk sync data pertama).

---

## Cara Aktifkan Auto-Kirim WA Terjadwal (4+ Nomor)

Agar WhatsApp terkirim **otomatis di background** bahkan saat HP/laptop mati:

1. Buka dashboard → menu **Sync & WA** → isi **minimal 4 nomor** untuk SNT dan/atau SNL (bisa klik **+ Tambah Nomor** untuk 5, 6, dst.).
2. Klik **Simpan Daftar Nomor**, lalu klik **Salin Secret SNT** dan **Salin Secret SNL**.
3. Di repository GitHub, buka **Settings → Secrets and variables → Actions → New repository secret**, lalu tambahkan:
   - `WA_PROVIDER` : `callmebot` *(100% gratis)* atau `fonnte` *(paket gratis tersedia)* — didukung juga: `wablas`, `meta`, `webhook`
   - `WA_API_TOKEN` : API token gateway WA (tidak wajib untuk `callmebot`)
   - `WA_SNT_NUMBERS` : paste hasil *Salin Secret SNT* (contoh `fonnte`: `62811xxx,62812xxx,62813xxx,62814xxx`; contoh `callmebot`: `62811xxx:apikey1,62812xxx:apikey2,62813xxx:apikey3,62814xxx:apikey4`)
   - `WA_SNL_NUMBERS` : paste hasil *Salin Secret SNL*
   - `WA_REMINDER_DAYS` *(opsional, default `3`)* : kirim pengingat mulai H- berapa
   - `WA_WEBHOOK_URL` *(opsional, khusus `wablas` / `webhook`)*
   - `WA_EXTRA_KEY` *(opsional, Phone Number ID untuk `meta` / API Key default untuk `callmebot`)*
4. Sumber data SharePoint 2027 (SNT di sheet `GW05`, SNL di sheet `TRK`) sudah tertanam di `sync-parser.ps1`. Opsional untuk privasi, simpan URL di Secret `SHAREPOINT_URL` dan `SHAREPOINT_VIEW_URL`.

Anti-spam sudah otomatis aktif lewat `data/wa-sent-state.json` — setiap jadwal baru dan digest harian hanya dikirim sekali per nomor.

---

## Cara Menambah Jadwal PM Langsung di Website

- Klik tombol **+ Tambah Jadwal** di header atas, tabel Dashboard, Kalender, atau menu **Sync & WA**.
- Jadwal langsung tersimpan di browser (`localStorage`) dan muncul di semua tampilan.
- Agar jadwal yang ditambah dari website **muncul di semua perangkat & otomatis memicu auto-kirim WA ke 4+ nomor**:
  - **Cara A (tanpa token):** klik **Export `custom-schedules.json`** lalu upload/ganti file `data/custom-schedules.json` di GitHub.
  - **Cara B (otomatis 1 klik):** buka **Sync & WA → Sync Langsung ke GitHub (Opsional)**, isi `owner/nama-repo`, branch `main`, dan Fine-grained GitHub Token (`Contents: Read & Write`). Token hanya disimpan di browser Anda.

Saat `data/custom-schedules.json` berubah di GitHub, workflow `sync-sharepoint.yml` otomatis berjalan, menggabungkan jadwal, mengirim WA ke semua 4+ nomor, dan men-deploy ulang GitHub Pages.

---

## Struktur File

- `index.html`, `styles.css`, `app.js` — Aplikasi web statis (GitHub Pages).
- `data/pm-data.json`, `data/pm-data.js` — Data jadwal PM gabungan (SharePoint + custom).
- `data/custom-schedules.json` — Jadwal tambahan dari website.
- `sync-parser.ps1` — Parser Excel SharePoint (dijalankan GitHub Actions).
- `scripts/send-wa-notify.ps1` — Pengirim auto-notif WA multi-nomor (dijalankan GitHub Actions).
- `.github/workflows/deploy-pages.yml` — Deploy otomatis GitHub Pages.
- `.github/workflows/sync-sharepoint.yml` — Auto-sync SharePoint + auto-kirim WA + deploy ulang Pages.
