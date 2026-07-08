# AR Pinch Box Studio Ultra

Static deploy-ready web app. Tidak perlu Vite, tidak perlu npm install, tidak perlu build.

## Gesture

- Start AR sekali untuk izin kamera.
- Pinch + drag = buat kotak baru.
- Lepas pinch = kotak terkunci permanen dan model 3D masuk.
- Pinch di dalam kotak = geser kotak.
- Pinch di sudut kotak = resize kotak.
- `C` = clear semua kotak.
- `Z` = undo kotak terakhir.
- `M` = toggle mirror tracking kalau arah tangan kebalik.

## Deploy Vercel

Upload isi folder ini ke GitHub. Di Vercel:

- Framework Preset: Other
- Install Command: kosong
- Build Command: kosong
- Output Directory: .

## Catatan

Model GLB memakai file asli di folder `models/`. Material/warna model tidak diubah. Hanya diberi lighting supaya terlihat di scene.
