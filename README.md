# CrisisMatch

Gmina publikuje listę potrzeb. Firmy odpowiadają ofertami: darem albo ceną, w całości albo w części, z dostawą albo bez. Gmina najpierw przyjmuje dary, potem zakupy. Może raz zaproponować inną cenę. Wydatki zatwierdza skarbnik. Punkt odbioru klika „Odebrano”, a system sam tworzy protokół dla RIO i NIK. Najważniejsze akcje działają też przez SMS.

- **Backend:** Python 3.9+ z SQLite. Używa tylko biblioteki standardowej, więc nie trzeba nic instalować.
- **Frontend:** React 19 z Vite.

---

## 1. Najszybsze uruchomienie (bez instalowania czegokolwiek)

Folder `frontend/dist` zawiera już zbudowany frontend, więc wystarczy Python:

```bash
cd backend
python server.py --reset      # --reset = świeża baza z danymi demo
```

Otwórz w przeglądarce **http://localhost:8000**.

> Na Windows użyj polecenia `py server.py --reset`, jeśli `python` nie działa.

## 2. Tryb programisty (zmiany w React widać od razu)

Potrzebny jest Node.js 18 lub nowszy. Uruchom dwa terminale:

```bash
# terminal 1 – backend
cd backend
python server.py

# terminal 2 – frontend
cd frontend
npm install
npm run dev                   # http://localhost:5173 (zapytania /api idą do backendu na :8000)
```

Wersja produkcyjna: `npm run build` zapisuje frontend w `frontend/dist`, a backend sam go serwuje.

## 3. Konta demo (hasło: `demo123`)

Na ekranie logowania każde konto ma przycisk, więc wystarczy kliknąć.

| Rola | E-mail |
|---|---|
| Gmina – referent | gmina@nysa.pl |
| Gmina – skarbnik | skarbnik@nysa.pl |
| Firma | aquatech@firma.pl, kowalski@firma.pl, energoserv@firma.pl, budmax@firma.pl, techserwis@firma.pl |
| Przewoźnik | transbud@przewoz.pl, inpost@przewoz.pl |
| Punkt odbioru | punkt@nysa.pl |

Publiczna lista potrzeb, czyli strona, na którą prowadzi kod QR, jest pod adresem `http://localhost:8000/#/publiczna/1` i działa bez logowania.

**Wskazówka na prezentację:** otwórz kilka okien przeglądarki, a w każdym zaloguj się na inną rolę. Do kolejnych ról użyj okna incognito albo innej przeglądarki, bo sesja zapisuje się w przeglądarce. Dane odświeżają się same co około 3 sekundy.

## 4. Scenariusz demo: 50 osuszaczy dla szkoły w Nysie

1. **Gmina** (gmina@nysa.pl) → Potrzeby → „Osuszacze powietrza”.
   - Na pasku pokrycia zielony kolor to dary, granatowy to zakupy, szary to brakująca ilość.
   - Oferty płatne są zablokowane, dopóki gmina nie rozpatrzy darów.
2. Gmina klika **„Przyjmij 10 szt.”** przy darze Hurtowni Kowalski.
3. Przy AquaTech pojawia się plakietka „Uwaga cena +45%”. Gmina klika **„Negocjuj”** i proponuje 600 zł. Firma ma 15 minut na odpowiedź.
4. **Firma** (aquatech@firma.pl) → Moje oferty → **„Przyjmuję 600 zł”**.
5. **Skarbnik** (skarbnik@nysa.pl) widzi automatyczne kontrole i klika **„Akceptuję (kontrasygnata)”**. Akceptacja jest potrzebna, bo 9 000 zł przekracza limit gminy wynoszący 5 000 zł.
6. Firma widzi teraz adres, okienko dostawy i SMS. Podgląd SMS-ów jest pod przyciskiem 📱 w prawym dolnym rogu.
7. **Punkt odbioru** (punkt@nysa.pl) klika **„Odebrano”**. Drugą dostawę potwierdza przez SMS: w symulatorze 📱 wpisuje `ODEBRANO 2`.
8. **Gmina** → Dokumenty → „Osuszacze powietrza”. Gotowy protokół zapiszesz jako PDF przyciskiem „Drukuj / zapisz PDF”. Zakładka Zrealizowane pokazuje podsumowanie.

Ścieżka z transportem:
1. Firma energoserv@firma.pl składa ofertę na agregaty z opcją „Bez dostawy”.
2. Gmina przyjmuje ofertę, a system sam tworzy zlecenie transportu.
3. Przewoźnik transbud@przewoz.pl zgłasza cenę za kurs.
4. Gmina → Transport → „Wybierz”.

## 5. Reguły biznesowe zapisane w kodzie (`backend/server.py`)

| Reguła | Gdzie w kodzie |
|---|---|
| Najpierw dary, potem zakupy: płatnej oferty nie da się przyjąć, dopóki czekają dary | `h_offer_accept` |
| Oferty częściowe z minimalną ilością (żeby nie było 20 dostaw po 1 szt.) | `h_offer_create`, „Przyjmij część” |
| Jedna kontrpropozycja ceny, 15 minut na odpowiedź, potem powrót do pierwotnej ceny | `h_offer_counter`, `expire_counters` |
| „Uwaga cena”, gdy cena jest o ponad 30% wyższa od średniej sprzed kryzysu | `PRICE_ALERT`, `enrich_offer` |
| Kontrasygnata skarbnika powyżej limitu gminy (dary jej nie wymagają) | `go_to_approval`, `h_approve` |
| Oferta bez dostawy automatycznie tworzy zlecenie transportu i SMS do przewoźników | `finalize` |
| Okienka dostaw z limitem: nie da się wybrać pełnego okienka | `h_offer_create`, tabela `slots` |
| Odbiór także przez SMS: `ODEBRANO <nr>`, `TAK <nr>`, `NIE <nr>` | `h_sms_incoming` |
| Protokół z dziennika zdarzeń; próg Pzp 170 000 zł netto wybiera właściwą podstawę | `h_protocol`, `PZP_THRESHOLD` |
| Podpowiedź zestawu ofert: najpierw dary, potem najtańsze | `suggest` |

## 6. Struktura

```
backend/
  server.py   – serwer HTTP, wszystkie endpointy API i logika
  db.py       – schemat SQLite i dane demo
frontend/
  src/App.jsx           – router, logowanie, symulator SMS
  src/ui.jsx            – wspólne komponenty (przyciski, plakietki, pasek postępu…)
  src/screens/Gmina.jsx – referent i skarbnik (G1–G10)
  src/screens/Firma.jsx – portal firmy (D1–D6)
  src/screens/Inne.jsx  – przewoźnik, punkt odbioru, strona publiczna
  dist/                 – zbudowana wersja (serwowana przez backend)
```

### API (wybrane)

| Metoda | Adres | Kto |
|---|---|---|
| POST | /api/login | wszyscy |
| GET | /api/public/gminy/1 | publiczne (QR) |
| GET/POST | /api/needs | gmina |
| GET | /api/needs/{id} | gmina (z ofertami i podpowiedzią) |
| POST | /api/needs/{id}/offers | firma |
| POST | /api/offers/{id}/accept · reject · counter | gmina |
| POST | /api/offers/{id}/respond | firma |
| GET | /api/treasurer · POST /api/offers/{id}/approve · deny | skarbnik |
| GET | /api/transport · POST /api/transport/{id}/bids · /api/transport/bids/{id}/choose | przewoźnik / gmina |
| GET | /api/point/deliveries · POST /api/offers/{id}/receive | punkt odbioru |
| POST | /api/sms/incoming · GET /api/sms/outbox | bramka SMS (symulacja) |
| GET | /api/needs/{id}/protocol · /api/stats · /api/firms | gmina |

## 7. Uproszczenia na hackathon i co dalej

- **SMS** jest symulowany (tabela `sms_outbox`). Prawdziwą bramkę, np. SMSAPI.pl albo Twilio, podłącza się w funkcji `sms()`.
- **Aktualizacje na żywo** działają przez odpytywanie serwera co 3 sekundy. Później można je zastąpić WebSocketami.
- **Kod QR:** jest link do publicznej strony. Obrazek QR można generować biblioteką `qrcode`.
- **Weryfikacja firm** (KRS, VAT, biała lista) jest na razie flagą w bazie. Docelowo trzeba podłączyć API Ministerstwa Finansów i KRS.
- **Logowanie gminy:** docelowo przez ePUAP lub profil zaufany. Podpis skarbnika: kwalifikowany albo profil zaufany.
- **Zmiana limitu kontrasygnaty** (`approval_limit` w tabeli `gminy`). Polecenie uruchom w folderze `backend`, przy zatrzymanym serwerze, i podaj nowy limit w złotych (tutaj 20 000):
  `python -c "import db; c=db.connect(); c.execute('UPDATE gminy SET approval_limit=20000 WHERE id=1'); c.commit()"`
