# e-KSCG Tracker na serveru sa više sajtova

Ovo je ista aplikacija kao na claude.ai, ali radi na vašem serveru i domenu:

- **Prijava** korisničkim imenom i lozinkom.
- **Uloge:**
  - administrator: sve, uključujući korisnike i uvoz;
  - izmjene;
  - samo pregled.
- **Istorija izmjena:** ko je, kada i šta promijenio.
- **Izmjene uživo:** izmjena jednog korisnika odmah se vidi kod svih koji imaju otvoren Tracker.
- **Korisnici se dodaju u samoj aplikaciji:** „Nalog i korisnici“.
- **Automatska dnevna rezervna kopija baze** (posljednjih 60 dana).

## Kako je podešeno da ne smeta ostalim sajtovima

- Aplikacija sluša **samo lokalno**, na `127.0.0.1:3087`. Spolja nije dostupna direktno i ne zauzima portove 80/443.
- Domen i HTTPS obezbjeđuje **web server koji već imate** (nginx, Apache ili panel). Dodaje se samo **jedan novi sajt/virtual host** za novi poddomen. Postojeći sajtovi se ne mijenjaju.
- Sve je u jednom folderu (`/opt/ekscg-tracker`) ili u jednom Docker kontejneru (`ekscg-tracker`), pa se lako i uklanja.

## Šta nikako ne raditi na ovom serveru

- **Ne mijenjajte OS šablon VPS-a** u hPanelu (ni na „Docker“). To briše sve sajtove.
- **Ne instalirajte drugi web server.** Na primjer, ne instalirajte nginx ako sajtovi rade na Apache-ju, i obrnuto.
- **Ne pokrećite `certbot` bez `-d novi.domen`.** Uvijek prije ponovnog učitavanja web servera provjerite konfiguraciju: `nginx -t` ili `apachectl configtest`.

---

## Najjednostavnije: Hostinger „Node.js web app“ (Websites → Add website)

Ako u hPanelu pri kreiranju sajta imate opciju **Node.js web app** (na planovima Business i Cloud), ovo je najlakši put. Aplikacija se dodaje kao **novi, zaseban sajt** i ne dira postojeće sajtove. Korake 0–3 ispod tada preskačete.

1. hPanel → **Websites** → **Add Website** → **Node.js web app**.
2. Izaberite **domen ili poddomen**, na primjer `tracker.vasdomen.me`.
3. Izaberite **GitHub** → povežite nalog → repozitorijum `lazaritslap/E-KSCG-TRACKER`, grana `main`.
4. Podešavanja builda:

   | Polje | Vrijednost |
   |---|---|
   | Framework | Express ili Other |
   | Node.js verzija | 20 ili 22 |
   | Entry file | `server.js` |
   | Build command | prazno (ili `npm install`) |
   | Output directory | prazno |

5. **Environment variables**, dodajte dvije promjenljive:

   | Promjenljiva | Vrijednost |
   |---|---|
   | `ADMIN_USER` | vaše korisničko ime |
   | `ADMIN_PASSWORD` | privremena lozinka od najmanje 10 znakova |

6. Kliknite **Deploy**. Kad se završi, nastavite od **Koraka 4** (prva prijava i prenos podataka).

**Kako to radi:**
- **Podaci:** baza se čuva u folderu `~/domains/<vaš domen>/ekscg-tracker-data`, van foldera koje Hostinger briše pri svakom deploy-u. Poslije prvog ažuriranja provjerite da su podaci ostali, i povremeno napravite „Izvoz podataka“ kao kopiju.
- **Nove verzije:** svaka izmjena na GitHub-u automatski se postavlja na sajt.
- **Neaktivnost:** aplikacija se gasi kad niko ne pristupa, pa prvo otvaranje poslije pauze traje sekundu-dvije duže.
- **Izmjene drugih korisnika:** ako hosting ne propušta prijenos uživo, izmjene drugih se pojavljuju najkasnije za 60 sekundi.

Ako opciju **Node.js web app** nemate (npr. na VPS-u), koristite korake ispod.

---

## Korak 0 – Provjera servera (samo čitanje, ništa se ne mijenja)

Povežite se na server (`ssh root@IP_SERVERA`) i pokrenite:

```bash
docker --version 2>/dev/null || echo "Docker NIJE instaliran"
node -v 2>/dev/null || echo "Node.js NIJE instaliran"
ss -ltnp | grep -E ':80 |:443 ' | head
ss -ltnp | grep 3087 || echo "Port 3087 je slobodan"
ls /etc/nginx/sites-enabled 2>/dev/null | head; ls /etc/apache2/sites-enabled 2>/dev/null | head
```

Iz rezultata se vidi:

- da li postoji **Docker** (onda koristite varijantu A) ili ga nema (varijanta B);
- **koji web server** drži portove 80/443 (`nginx`, `apache2`/`httpd`, `litespeed`, `traefik`…);
- da li je **port 3087 slobodan**. Ako nije, izaberite drugi, na primjer 3097, i koristite ga svuda umjesto 3087.

---

## Korak 1 – GitHub (urađeno)

- Kod je u repozitorijumu `github.com/lazaritslap/E-KSCG-TRACKER`.
- Pri svakoj izmjeni na grani `main` GitHub (kartica **Actions**) automatski pravi Docker sliku `ghcr.io/lazaritslap/e-kscg-tracker:latest`.
- **Jednom** treba sliku učiniti javnom, da je server može preuzeti bez lozinke: GitHub profil → **Packages** → `e-kscg-tracker` → **Package settings** → **Change visibility** → **Public**. U slici je samo kod aplikacije, bez ikakvih podataka.

---

## Korak 2A – Pokretanje sa Dockerom (ako je Docker već instaliran)

```bash
mkdir -p /opt/ekscg-tracker && cd /opt/ekscg-tracker
curl -fsSLO https://raw.githubusercontent.com/lazaritslap/E-KSCG-TRACKER/main/docker-compose.yml
nano docker-compose.yml      # upišite ADMIN_USER i ADMIN_PASSWORD; po potrebi promijenite port 3087
docker compose up -d
docker compose logs --tail 20   # treba da piše "e-KSCG Tracker radi na ..."
curl -s http://127.0.0.1:3087/api/me   # odgovor "Potrebna je prijava" znači da radi
```

Ako je repozitorijum privatan, `curl` neće moći da preuzme fajl. Tada fajl `docker-compose.yml` napravite ručno (`nano docker-compose.yml`) i zalijepite njegov sadržaj.

**Ažuriranje na novu verziju:**

```bash
cd /opt/ekscg-tracker && docker compose pull && docker compose up -d
```

Podaci ostaju u Docker volumenu `tracker-data`.

## Korak 2B – Pokretanje bez Dockera (Node.js + systemd)

Ako Node.js nije instaliran (ovo ne dira ostale sajtove):

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs git
```

Zatim:

```bash
cd /opt && git clone https://github.com/lazaritslap/E-KSCG-TRACKER.git ekscg-tracker
adduser --system --group --no-create-home tracker
mkdir -p /opt/ekscg-tracker/data && chown -R tracker:tracker /opt/ekscg-tracker
cd /opt/ekscg-tracker && sudo -u tracker node server.js user add VASE.IME admin
cp deploy/ekscg-tracker.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now ekscg-tracker
curl -s http://127.0.0.1:3087/api/me   # odgovor "Potrebna je prijava" znači da radi
```

Kod privatnog repozitorijuma `git clone` traži GitHub korisničko ime i token (Personal access token sa pravom „read“).

**Ažuriranje na novu verziju:**

```bash
cd /opt/ekscg-tracker && git pull && chown -R tracker:tracker . && systemctl restart ekscg-tracker
```

---

## Korak 3 – Domen (npr. `tracker.vasdomen.me`)

1. **DNS:** dodajte A zapis `tracker` → IP adresa servera.
2. **Novi sajt u postojećem web serveru**, koji prosljeđuje na `http://127.0.0.1:3087`. Izaberite opciju koja odgovara vašem serveru.

### Ako koristite panel (CloudPanel, aaPanel, HestiaCP, Plesk, CyberPanel…)

U panelu dodajte novi sajt tipa **Reverse proxy** (ili „Proxy“ / „Node.js app“) za domen `tracker.vasdomen.me` sa odredištem `http://127.0.0.1:3087`. SSL (Let's Encrypt) uključite iz panela.

### Ako je nginx bez panela

```bash
cp /opt/ekscg-tracker/deploy/nginx-ekscg-tracker.conf /etc/nginx/sites-available/ekscg-tracker
nano /etc/nginx/sites-available/ekscg-tracker      # upišite svoj domen umjesto tracker.vasdomen.me
ln -s /etc/nginx/sites-available/ekscg-tracker /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d tracker.vasdomen.me
```

Kod Docker varijante fajl `deploy/nginx-ekscg-tracker.conf` preuzmite sa GitHub-a ili ga napravite ručno.

### Ako je Apache bez panela

```bash
a2enmod proxy proxy_http headers
nano /etc/apache2/sites-available/ekscg-tracker.conf
```

U taj fajl upišite:

```apache
<VirtualHost *:80>
    ServerName tracker.vasdomen.me
    ProxyPreserveHost On
    RequestHeader set X-Forwarded-Proto "https" env=HTTPS
    ProxyPass        /api/events http://127.0.0.1:3087/api/events flushpackets=on timeout=3600
    ProxyPassReverse /api/events http://127.0.0.1:3087/api/events
    ProxyPass        / http://127.0.0.1:3087/
    ProxyPassReverse / http://127.0.0.1:3087/
</VirtualHost>
```

Zatim:

```bash
a2ensite ekscg-tracker && apachectl configtest && systemctl reload apache2
certbot --apache -d tracker.vasdomen.me
```

---

## Korak 4 – Prva prijava i prenos podataka

1. Otvorite `https://tracker.vasdomen.me` i prijavite se:
   - kod Docker varijante sa `ADMIN_USER` / `ADMIN_PASSWORD`;
   - kod varijante bez Dockera nalogom koji ste napravili komandom `user add`.
2. **Nalog i korisnici** → promijenite lozinku. Kod Docker varijante privremena lozinka iz Compose fajla poslije toga više ne važi.
3. Prenesite podatke:
   - u claude.ai Trackeru kliknite **Izvoz podataka** → **Preuzmi fajl**;
   - na svom domenu, na ekranu **Prvo pokretanje: uvoz podataka**, izaberite taj fajl.
4. Dodajte kolege u **Nalog i korisnici** → **Novi korisnik**.
5. Na telefonu dodajte stranicu na početni ekran:
   - iPhone: Podijeli → Dodaj na početni ekran;
   - Android: ⋮ → Instaliraj aplikaciju.

---

## Rezervne kopije

- **Automatski na serveru:** stanje baze se čuva na početku svakog dana, posljednjih 60 dana.
  - Docker: u volumenu `tracker-data`, folder `backups/`.
  - Bez Dockera: `/opt/ekscg-tracker/data/backups/`.
- **Ručno:** u aplikaciji **Izvoz podataka**, na primjer jednom sedmično. Taj fajl se može uvesti nazad.

## Uklanjanje (ako ikada zatreba)

- **Docker:** `cd /opt/ekscg-tracker && docker compose down`. Podaci ostaju u volumenu dok ga ne obrišete: `docker volume rm ekscg-tracker_tracker-data`.
- **Bez Dockera:**

  ```bash
  systemctl disable --now ekscg-tracker
  rm /etc/systemd/system/ekscg-tracker.service
  ```

- **U oba slučaja** uklonite i virtual host za `tracker.vasdomen.me` iz web servera ili panela.

## Ako nešto ne radi

| Problem | Šta provjeriti |
|---|---|
| 502 Bad Gateway | Aplikacija ne radi ili je pogrešan port. `curl http://127.0.0.1:3087/api/me`, zatim `docker compose logs` ili `journalctl -u ekscg-tracker -n 50` |
| Docker ne može da preuzme sliku | Paket na GitHub-u nije javni (Korak 1) |
| Izmjene se ne vide uživo kod drugih | U proxy podešavanju mora postojati poseban blok za `/api/events` bez baferovanja (nginx: `proxy_buffering off`; Apache: `flushpackets=on`) |
| „Previše pokušaja“ | 10 pogrešnih prijava sa iste adrese. Sačekajte 15 minuta |
