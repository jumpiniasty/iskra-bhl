"""Schemat bazy SQLite i dane demo dla CrisisMatch."""
import hashlib
import os
import sqlite3
import time

DB_PATH = os.environ.get("CRISISMATCH_DB", os.path.join(os.path.dirname(__file__), "crisismatch.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS gminy (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL,              -- skrót do numerów zamówień, np. NYS
    contact_name TEXT,
    contact_phone TEXT,
    point_name TEXT,                 -- punkt odbioru
    point_address TEXT,
    dont_bring TEXT,                 -- „czego NIE przywozić”
    approval_limit REAL DEFAULT 5000 -- powyżej tej kwoty płatna oferta wymaga kontrasygnaty skarbnika
);

CREATE TABLE IF NOT EXISTS firms (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    nip TEXT,
    city TEXT,
    distance_km INTEGER,
    categories TEXT,                 -- lista po przecinku
    is_carrier INTEGER DEFAULT 0,
    verified INTEGER DEFAULT 0,      -- KRS/CEIDG + VAT + biała lista
    phone TEXT,
    readiness TEXT                   -- deklaracja gotowości (umowa ramowa)
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('gmina','skarbnik','firma','przewoznik','punkt')),
    gmina_id INTEGER REFERENCES gminy(id),
    firm_id INTEGER REFERENCES firms(id),
    phone TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS slots (
    id INTEGER PRIMARY KEY,
    gmina_id INTEGER NOT NULL REFERENCES gminy(id),
    label TEXT NOT NULL,             -- np. 16:00–17:00
    capacity INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS needs (
    id INTEGER PRIMARY KEY,
    gmina_id INTEGER NOT NULL REFERENCES gminy(id),
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    unit TEXT NOT NULL,
    qty INTEGER NOT NULL,
    min_qty INTEGER DEFAULT 1,
    max_price REAL,                  -- maks. cena za jednostkę (ostrzeżenie dla firm)
    ref_price REAL,                  -- średnia cena sprzed kryzysu
    deadline TEXT,                   -- tekst, np. „dziś do 18:00”
    urgent INTEGER DEFAULT 0,
    collect_until INTEGER,           -- koniec zbierania ofert (epoch s)
    status TEXT DEFAULT 'aktywna',
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS offers (
    id INTEGER PRIMARY KEY,
    need_id INTEGER NOT NULL REFERENCES needs(id),
    firm_id INTEGER NOT NULL REFERENCES firms(id),
    qty INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('dar','platna')),
    unit_price REAL DEFAULT 0,       -- cena zaproponowana przez firmę
    final_price REAL,                -- cena po negocjacji (jeśli była)
    with_delivery INTEGER DEFAULT 1,
    slot_id INTEGER REFERENCES slots(id),
    status TEXT NOT NULL DEFAULT 'oczekuje',
        -- oczekuje | kontrpropozycja | u_skarbnika | przyjeta | odebrana | odrzucona
    accepted_qty INTEGER,
    counter_price REAL,
    counter_until INTEGER,
    counter_used INTEGER DEFAULT 0,
    reject_reason TEXT,
    received_qty INTEGER,
    received_note TEXT,
    received_at INTEGER,
    accepted_by INTEGER REFERENCES users(id),
    approved_by INTEGER REFERENCES users(id),
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS transport_orders (
    id INTEGER PRIMARY KEY,
    offer_id INTEGER NOT NULL REFERENCES offers(id),
    status TEXT NOT NULL DEFAULT 'szukamy',   -- szukamy | przypisane | dostarczone
    carrier_id INTEGER REFERENCES firms(id),
    price REAL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS transport_bids (
    id INTEGER PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES transport_orders(id),
    carrier_id INTEGER NOT NULL REFERENCES firms(id),
    price REAL NOT NULL,             -- 0 = za darmo
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS events (       -- dziennik zdarzeń: z niego powstaje protokół
    id INTEGER PRIMARY KEY,
    ts INTEGER NOT NULL,
    user_id INTEGER REFERENCES users(id),
    need_id INTEGER,
    offer_id INTEGER,
    type TEXT NOT NULL,
    details TEXT
);

CREATE TABLE IF NOT EXISTS sms_outbox (   -- symulacja bramki SMS
    id INTEGER PRIMARY KEY,
    ts INTEGER NOT NULL,
    phone TEXT NOT NULL,
    text TEXT NOT NULL,
    direction TEXT NOT NULL DEFAULT 'out'  -- out | in
);
"""


def connect():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def hash_password(password, salt=None):
    salt = salt or os.urandom(8).hex()
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 60000).hex()
    return f"{salt}${digest}"


def check_password(password, stored):
    salt, _ = stored.split("$", 1)
    return hash_password(password, salt) == stored


def init_db(reset=False):
    if reset and os.path.exists(DB_PATH):
        os.remove(DB_PATH)
    conn = connect()
    conn.executescript(SCHEMA)
    if conn.execute("SELECT COUNT(*) FROM gminy").fetchone()[0] == 0:
        seed(conn)
    conn.commit()
    conn.close()


def seed(conn):
    now = int(time.time())
    c = conn.cursor()
    c.execute(
        """INSERT INTO gminy (id,name,code,contact_name,contact_phone,point_name,point_address,dont_bring,approval_limit)
           VALUES (1,'Gmina Nysa','NYS','Anna Nowak','600123456','Szkoła Podstawowa nr 12',
                   'ul. Odyńca 18, Nysa','ubrań, pieczywa, makaronu',5000)"""
    )
    firms = [
        (1, "AquaTech sp. z o.o.", "7541234567", "Opole", 21, "Osuszanie i pompy,Wynajem sprzętu", 0, 1, "774001122", "Osuszacze 20 szt. w 4 h"),
        (2, "Budmax", "7539876543", "Nysa", 12, "Sprzątanie,Osuszanie i pompy", 0, 1, "774112233", None),
        (3, "Hurtownia Kowalski", "7531112233", "Nysa", 4, "Sprzątanie,Woda i żywność,Osuszanie i pompy", 0, 1, "774223344", None),
        (4, "TechSerwis Opole", "7545556677", "Opole", 48, "Osuszanie i pompy", 0, 1, "774334455", None),
        (5, "EnergoServ", "7478889900", "Brzeg", 34, "Energia", 0, 1, "774445566", "Agregaty 10 szt. w 6 h"),
        (6, "Hurtownia Nowa", "7530001122", "Nysa", 5, "Woda i żywność", 0, 0, "774556677", None),
        (7, "TransBud Nysa", "7532223344", "Nysa", 3, "Transport", 1, 1, "600222333", None),
        (8, "InPost (oddział Nysa)", "6793087624", "Nysa", 2, "Transport", 1, 1, "600444555", None),
    ]
    c.executemany(
        "INSERT INTO firms (id,name,nip,city,distance_km,categories,is_carrier,verified,phone,readiness) VALUES (?,?,?,?,?,?,?,?,?,?)",
        firms,
    )
    pw = hash_password("demo123")
    users = [
        ("gmina@nysa.pl", "Anna Nowak", "gmina", 1, None, "600123456"),
        ("skarbnik@nysa.pl", "Jan Wiśniewski", "skarbnik", 1, None, "600987654"),
        ("punkt@nysa.pl", "Punkt SP nr 12", "punkt", 1, None, "600123456"),
        ("aquatech@firma.pl", "Piotr Zając (AquaTech)", "firma", None, 1, "774001122"),
        ("budmax@firma.pl", "Ewa Lis (Budmax)", "firma", None, 2, "774112233"),
        ("kowalski@firma.pl", "Marek Kowalski", "firma", None, 3, "774223344"),
        ("techserwis@firma.pl", "Tomasz Bąk (TechSerwis)", "firma", None, 4, "774334455"),
        ("energoserv@firma.pl", "Ola Wróbel (EnergoServ)", "firma", None, 5, "774445566"),
        ("transbud@przewoz.pl", "Kamil Nowicki (TransBud)", "przewoznik", None, 7, "600222333"),
        ("inpost@przewoz.pl", "Dyspozytor InPost", "przewoznik", None, 8, "600444555"),
    ]
    c.executemany(
        "INSERT INTO users (email,name,password_hash,role,gmina_id,firm_id,phone) VALUES (?,?,?,?,?,?,?)",
        [(e, n, pw, r, g, f, p) for e, n, r, g, f, p in users],
    )
    slots = [(1, "14:00–15:00", 3), (2, "15:00–16:00", 2), (3, "16:00–17:00", 2), (4, "17:00–18:00", 3), (5, "18:00–19:00", 3)]
    c.executemany("INSERT INTO slots (id,gmina_id,label,capacity) VALUES (?,1,?,?)", slots)

    needs = [
        # id, category, name, unit, qty, min, max_price, ref_price, deadline, urgent, collect_min
        (1, "Energia", "Agregaty prądotwórcze 5 kW", "szt.", 10, 1, 2200, 1700, "dziś do 19:00", 1, 25),
        (2, "Osuszanie i pompy", "Osuszacze powietrza", "szt.", 50, 5, 700, 550, "dziś do 18:00", 1, 30),
        (3, "Sprzątanie", "Rękawice robocze", "par", 300, 20, 12, 8, "jutro do 12:00", 0, 120),
        (4, "Sprzątanie", "Worki na śmieci 120 l", "szt.", 1000, 100, 1.5, 1, "jutro do 12:00", 0, 120),
        (5, "Osuszanie i pompy", "Pompy szlamowe (wynajem / dzień)", "szt.", 4, 1, 700, 500, "dziś do 20:00", 1, 40),
        (6, "Higiena", "Środki czystości", "opak.", 100, 10, 25, 18, "jutro do 12:00", 0, 120),
    ]
    for nid, cat, name, unit, qty, mn, mx, ref, dl, urg, mins in needs:
        c.execute(
            """INSERT INTO needs (id,gmina_id,category,name,unit,qty,min_qty,max_price,ref_price,deadline,urgent,collect_until,created_at)
               VALUES (?,1,?,?,?,?,?,?,?,?,?,?,?)""",
            (nid, cat, name, unit, qty, mn, mx, ref, dl, urg, now + mins * 60, now - 3600),
        )

    def offer(oid, need, firm, qty, kind, price, delivery, slot, status, acc=None, rec=None, ago=1800):
        c.execute(
            """INSERT INTO offers (id,need_id,firm_id,qty,kind,unit_price,final_price,with_delivery,slot_id,status,
                                   accepted_qty,received_qty,received_at,accepted_by,created_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (oid, need, firm, qty, kind, price, price if status in ("przyjeta", "odebrana") else None, delivery, slot,
             status, acc, rec, now - 600 if rec else None, 1 if acc else None, now - ago),
        )

    # Osuszacze: dar Budmax przyjęty i odebrany, dar Kowalskiego czeka, dwie oferty płatne
    offer(1, 2, 2, 20, "dar", 0, 1, 1, "odebrana", acc=20, rec=20, ago=3000)
    offer(2, 2, 3, 10, "dar", 0, 1, 4, "oczekuje", ago=900)
    offer(3, 2, 1, 15, "platna", 800, 1, 3, "oczekuje", ago=700)
    offer(4, 2, 4, 15, "platna", 800, 1, None, "oczekuje", ago=400)
    # Agregaty: EnergoServ bez dostawy (czeka), wcześniej przyjęte 2 szt. od AquaTech (wynajem)
    offer(5, 1, 5, 4, "platna", 1800, 0, 5, "oczekuje", ago=600)
    offer(6, 1, 1, 2, "platna", 1700, 1, 2, "odebrana", acc=2, rec=2, ago=5000)
    # Rękawice i worki: dary
    offer(7, 3, 3, 120, "dar", 0, 1, 1, "odebrana", acc=120, rec=120, ago=7000)
    offer(8, 4, 2, 400, "dar", 0, 1, 1, "odebrana", acc=400, rec=400, ago=7000)
    offer(9, 6, 2, 30, "dar", 0, 1, 1, "odebrana", acc=30, rec=30, ago=6000)
    offer(10, 5, 1, 1, "platna", 500, 1, 2, "przyjeta", acc=1, ago=4000)

    events = [
        (now - 3600, 1, 2, None, "potrzeba_dodana", "Osuszacze powietrza – 50 szt."),
        (now - 3000, None, 2, 1, "oferta_zlozona", "Budmax: dar 20 szt."),
        (now - 2900, 1, 2, 1, "oferta_przyjeta", "Dar Budmax – 20 szt."),
        (now - 600, None, 2, 1, "odebrano", "Punkt SP nr 12: odebrano 20 szt."),
        (now - 900, None, 2, 2, "oferta_zlozona", "Hurtownia Kowalski: dar 10 szt."),
        (now - 700, None, 2, 3, "oferta_zlozona", "AquaTech: 15 szt. × 800 zł"),
        (now - 400, None, 2, 4, "oferta_zlozona", "TechSerwis Opole: 15 szt. × 800 zł"),
    ]
    c.executemany("INSERT INTO events (ts,user_id,need_id,offer_id,type,details) VALUES (?,?,?,?,?,?)", events)
