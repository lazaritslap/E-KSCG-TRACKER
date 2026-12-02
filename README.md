# e-KSCG Project Tracker

Aplikacija za praćenje plana razvoja platforme e-KSCG 2026/2027:
- aktivnosti, pitanja i odluke;
- finansije: ugovor o održavanju, dug i rate, cijene nadogradnji;
- istorija izmjena;
- prijava korisnika sa ulogama.

- **Pokretanje:** Docker. Slika `ghcr.io/lazaritslap/e-kscg-tracker:latest` se pravi automatski na GitHub-u pri svakoj izmjeni grane `main`. Može se pokrenuti i bez Dockera, sa Node.js 18+.
- **Baza:** fajl na serveru, u Docker volumenu `tracker-data`. Nije potreban poseban servis baze.
- **Uputstvo za instalaciju:** [UPUTSTVO.md](UPUTSTVO.md).

| Fajl | Namjena |
|---|---|
| `server.js`, `package.json` | server (Node.js 18+, bez dodatnih paketa); radi i kao Hostinger „Node.js web app“ |
| `public/` | aplikacija (jedna stranica) |
| `Dockerfile` | pravljenje Docker slike |
| `docker-compose.yml` | pokretanje na serveru (sluša samo na `127.0.0.1:3087`; domen i HTTPS daje postojeći web server) |
| `.github/workflows/docker-image.yml` | automatsko pravljenje slike na GitHub-u |
| `deploy/` | podešavanje bez Dockera (systemd + nginx) |

Podaci projekta se **ne nalaze** u ovom repozitorijumu. Čuvaju se samo na serveru.
