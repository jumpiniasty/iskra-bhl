"""CrisisMatch – backend (Python, tylko biblioteka standardowa + SQLite).

Uruchomienie:  python server.py            (port 8000)
               python server.py --reset    (świeża baza z danymi demo)
"""
import json
import mimetypes
import os
import re
import secrets
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import db

PORT = int(os.environ.get("PORT", 8000))
DIST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "frontend", "dist")
PZP_THRESHOLD = 170000      # próg stosowania Pzp (netto) od 2026 r.
PRICE_ALERT = 1.30          # „Uwaga cena”: > 30% powyżej średniej sprzed kryzysu
COUNTER_SECONDS = 15 * 60   # czas firmy na odpowiedź na kontrpropozycję
ACTIVE = ("u_skarbnika", "przyjeta", "odebrana")  # statusy, które pokrywają potrzebę


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


# ---------------------------------------------------------------- pomocnicze

def zl(x):
    """Kwota z odstępem tysięcy: 9 000."""
    return f"{x:,.0f}".replace(",", " ")


def now():
    return int(time.time())


def rows(cur):
    return [dict(r) for r in cur.fetchall()]


def one(cur):
    r = cur.fetchone()
    return dict(r) if r else None


def ref_no(conn, offer_id):
    code = conn.execute(
        "SELECT g.code FROM offers o JOIN needs n ON n.id=o.need_id JOIN gminy g ON g.id=n.gmina_id WHERE o.id=?",
        (offer_id,),
    ).fetchone()[0]
    return f"CM/{code}/2026/{offer_id:04d}"


def log(conn, user, typ, details, need_id=None, offer_id=None):
    conn.execute(
        "INSERT INTO events (ts,user_id,need_id,offer_id,type,details) VALUES (?,?,?,?,?,?)",
        (now(), user["id"] if user else None, need_id, offer_id, typ, details),
    )


def sms(conn, phone, text, direction="out"):
    """Symulowana bramka SMS – w produkcji: SMSAPI.pl / Twilio. Bez polskich znaków."""
    table = str.maketrans("ąćęłńóśźżĄĆĘŁŃÓŚŹŻ", "acelnoszzACELNOSZZ")
    conn.execute(
        "INSERT INTO sms_outbox (ts,phone,text,direction) VALUES (?,?,?,?)",
        (now(), phone, text.translate(table), direction),
    )


def expire_counters(conn):
    """Kontrpropozycje bez odpowiedzi po 15 min wracają do pierwotnej ceny."""
    for o in rows(conn.execute(
            "SELECT id, need_id FROM offers WHERE status='kontrpropozycja' AND counter_until < ?", (now(),))):
        conn.execute("UPDATE offers SET status='oczekuje', counter_price=NULL WHERE id=?", (o["id"],))
        log(conn, None, "kontrpropozycja_wygasla", "Brak odpowiedzi firmy w 15 min", o["need_id"], o["id"])


def need_coverage(conn, need_id):
    r = conn.execute(
        f"""SELECT COALESCE(SUM(CASE WHEN kind='dar' THEN accepted_qty END),0) AS dary,
                   COALESCE(SUM(CASE WHEN kind='platna' THEN accepted_qty END),0) AS zakupy
            FROM offers WHERE need_id=? AND status IN {ACTIVE}""",
        (need_id,),
    ).fetchone()
    return {"dary": r["dary"], "zakupy": r["zakupy"]}


def enrich_need(conn, n):
    cov = need_coverage(conn, n["id"])
    n["covered_dary"] = cov["dary"]
    n["covered_zakupy"] = cov["zakupy"]
    n["remaining"] = max(0, n["qty"] - cov["dary"] - cov["zakupy"])
    n["pending_offers"] = conn.execute(
        "SELECT COUNT(*) FROM offers WHERE need_id=? AND status IN ('oczekuje','kontrpropozycja')", (n["id"],)
    ).fetchone()[0]
    n["seconds_left"] = max(0, (n["collect_until"] or 0) - now())
    return n


def enrich_offer(conn, o):
    need = one(conn.execute("SELECT name, unit, ref_price, max_price FROM needs WHERE id=?", (o["need_id"],)))
    firm = one(conn.execute("SELECT name, verified, phone, city FROM firms WHERE id=?", (o["firm_id"],)))
    slot = one(conn.execute("SELECT label FROM slots WHERE id=?", (o["slot_id"],))) if o["slot_id"] else None
    o["need_name"], o["unit"] = need["name"], need["unit"]
    o["firm_name"], o["firm_verified"], o["firm_phone"], o["firm_city"] = firm["name"], firm["verified"], firm["phone"], firm["city"]
    o["slot_label"] = slot["label"] if slot else None
    o["ref_price"] = need["ref_price"]
    price = o["final_price"] or o["unit_price"]
    o["price_alert"] = bool(o["kind"] == "platna" and need["ref_price"] and o["unit_price"] > need["ref_price"] * PRICE_ALERT)
    o["price_vs_ref_pct"] = round((o["unit_price"] / need["ref_price"] - 1) * 100) if o["kind"] == "platna" and need["ref_price"] else None
    o["value"] = round((o["accepted_qty"] or o["qty"]) * (price or 0), 2)
    o["ref_no"] = ref_no(conn, o["id"])
    o["counter_seconds_left"] = max(0, (o["counter_until"] or 0) - now()) if o["status"] == "kontrpropozycja" else None
    t = one(conn.execute("SELECT * FROM transport_orders WHERE offer_id=?", (o["id"],)))
    o["transport"] = t
    return o


def get_offer(conn, offer_id):
    o = one(conn.execute("SELECT * FROM offers WHERE id=?", (offer_id,)))
    if not o:
        raise ApiError(404, "Nie ma takiej oferty")
    return o


def remaining_for(conn, need_id, exclude_offer=None):
    need = one(conn.execute("SELECT qty FROM needs WHERE id=?", (need_id,)))
    used = conn.execute(
        f"SELECT COALESCE(SUM(accepted_qty),0) FROM offers WHERE need_id=? AND status IN {ACTIVE} AND id IS NOT ?",
        (need_id, exclude_offer),
    ).fetchone()[0]
    return need["qty"] - used


def gmina_of_offer(conn, offer_id):
    return one(conn.execute(
        "SELECT g.* FROM offers o JOIN needs n ON n.id=o.need_id JOIN gminy g ON g.id=n.gmina_id WHERE o.id=?",
        (offer_id,),
    ))


def finalize(conn, user, o):
    """Oferta ostatecznie przyjęta: SMS do firmy, ewentualne zlecenie transportu."""
    conn.execute("UPDATE offers SET status='przyjeta' WHERE id=?", (o["id"],))
    g = gmina_of_offer(conn, o["id"])
    slot = one(conn.execute("SELECT label FROM slots WHERE id=?", (o["slot_id"],))) if o["slot_id"] else None
    firm = one(conn.execute("SELECT phone FROM firms WHERE id=?", (o["firm_id"],)))
    need = one(conn.execute("SELECT name FROM needs WHERE id=?", (o["need_id"],)))
    no = ref_no(conn, o["id"])
    when = slot["label"] if slot else "do uzgodnienia"
    if o["with_delivery"]:
        sms(conn, firm["phone"], f"CrisisMatch: oferta przyjeta ({no}). {o['accepted_qty']} x {need['name']}, "
                                 f"{g['point_name']}, {g['point_address']}, okienko {when}. Kontakt: {g['contact_phone']}.")
    else:
        conn.execute("INSERT INTO transport_orders (offer_id,status,created_at) VALUES (?, 'szukamy', ?)", (o["id"], now()))
        sms(conn, firm["phone"], f"CrisisMatch: oferta przyjeta ({no}). Przewoznika szukamy automatycznie – podamy godzine odbioru.")
        for c in rows(conn.execute("SELECT phone FROM firms WHERE is_carrier=1")):
            sms(conn, c["phone"], f"CrisisMatch: nowe zlecenie transportu ({no}) do {g['point_name']}. Zobacz w aplikacji.")
        log(conn, None, "zlecenie_transportu", f"Utworzono zlecenie transportu do oferty {no}", o["need_id"], o["id"])
    log(conn, user, "oferta_ostatecznie_przyjeta", f"{no}: {o['accepted_qty']} szt.", o["need_id"], o["id"])


def go_to_approval(conn, user, o):
    """Płatna oferta: powyżej limitu gminy idzie do skarbnika (kontrasygnata), poniżej – od razu przyjęta."""
    o = get_offer(conn, o["id"])
    g = gmina_of_offer(conn, o["id"])
    value = o["accepted_qty"] * (o["final_price"] or o["unit_price"])
    if o["kind"] == "platna" and value > g["approval_limit"]:
        conn.execute("UPDATE offers SET status='u_skarbnika' WHERE id=?", (o["id"],))
        log(conn, user, "do_skarbnika", f"Wartość {value:.0f} zł > limit {g['approval_limit']:.0f} zł – wymagana kontrasygnata",
            o["need_id"], o["id"])
    else:
        finalize(conn, user, o)


# ---------------------------------------------------------------- handlery API

def h_login(conn, user, params, body, query):
    u = one(conn.execute("SELECT * FROM users WHERE email=?", ((body.get("email") or "").strip().lower(),)))
    if not u or not db.check_password(body.get("password") or "", u["password_hash"]):
        raise ApiError(401, "Nieprawidłowy e-mail lub hasło")
    token = secrets.token_urlsafe(24)
    conn.execute("INSERT INTO sessions (token,user_id,created_at) VALUES (?,?,?)", (token, u["id"], now()))
    return {"token": token, "user": public_user(conn, u)}


def public_user(conn, u):
    out = {k: u[k] for k in ("id", "email", "name", "role", "gmina_id", "firm_id", "phone")}
    if u["gmina_id"]:
        out["gmina"] = one(conn.execute("SELECT * FROM gminy WHERE id=?", (u["gmina_id"],)))
    if u["firm_id"]:
        out["firm"] = one(conn.execute("SELECT * FROM firms WHERE id=?", (u["firm_id"],)))
    return out


def h_me(conn, user, *_):
    return public_user(conn, user)


def h_public_gmina(conn, user, params, body, query):
    g = one(conn.execute("SELECT id,name,contact_name,contact_phone,point_name,point_address,dont_bring FROM gminy WHERE id=?",
                         (params[0],)))
    if not g:
        raise ApiError(404, "Nie ma takiej gminy")
    needs = [enrich_need(conn, n) for n in rows(conn.execute(
        "SELECT * FROM needs WHERE gmina_id=? AND status='aktywna' ORDER BY urgent DESC, id", (g["id"],)))]
    slots = rows(conn.execute(
        """SELECT s.*, (SELECT COUNT(*) FROM offers o WHERE o.slot_id=s.id AND o.status NOT IN ('odrzucona')) AS used
           FROM slots s WHERE gmina_id=? ORDER BY id""", (g["id"],)))
    return {"gmina": g, "needs": needs, "slots": slots}


def h_needs(conn, user, params, body, query):
    needs = rows(conn.execute("SELECT * FROM needs WHERE gmina_id=? ORDER BY status, urgent DESC, id", (user["gmina_id"],)))
    return [enrich_need(conn, n) for n in needs]


def h_need_create(conn, user, params, body, query):
    req = ["category", "name", "unit", "qty"]
    if any(not body.get(k) for k in req):
        raise ApiError(400, "Uzupełnij kategorię, nazwę, jednostkę i ilość")
    minutes = int(body.get("collect_minutes") or 30)
    cur = conn.execute(
        """INSERT INTO needs (gmina_id,category,name,unit,qty,min_qty,max_price,ref_price,deadline,urgent,collect_until,created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
        (user["gmina_id"], body["category"], body["name"], body["unit"], int(body["qty"]), int(body.get("min_qty") or 1),
         float(body["max_price"]) if body.get("max_price") else None,
         float(body["ref_price"]) if body.get("ref_price") else None,
         body.get("deadline") or "", 1 if body.get("urgent") else 0, now() + minutes * 60, now()),
    )
    nid = cur.lastrowid
    if body.get("dont_bring") is not None:
        conn.execute("UPDATE gminy SET dont_bring=? WHERE id=?", (body["dont_bring"], user["gmina_id"]))
    log(conn, user, "potrzeba_dodana", f"{body['name']} – {body['qty']} {body['unit']}", nid)
    # powiadom firmy z kategorii (SMS)
    for f in rows(conn.execute("SELECT phone, categories FROM firms WHERE is_carrier=0")):
        if body["category"] in (f["categories"] or ""):
            sms(conn, f["phone"], f"CrisisMatch: gmina potrzebuje: {body['name']} ({body['qty']} {body['unit']}). Zobacz liste.")
    return enrich_need(conn, one(conn.execute("SELECT * FROM needs WHERE id=?", (nid,))))


def h_need_detail(conn, user, params, body, query):
    n = one(conn.execute("SELECT * FROM needs WHERE id=?", (params[0],)))
    if not n:
        raise ApiError(404, "Nie ma takiej potrzeby")
    n = enrich_need(conn, n)
    if user["role"] in ("gmina", "skarbnik"):
        offers = [enrich_offer(conn, o) for o in rows(conn.execute("SELECT * FROM offers WHERE need_id=?", (n["id"],)))]
        order = {"oczekuje": 0, "kontrpropozycja": 1, "u_skarbnika": 2, "przyjeta": 3, "odebrana": 4, "odrzucona": 5}
        offers.sort(key=lambda o: (order[o["status"]], o["kind"] != "dar", o["unit_price"]))
        n["offers"] = offers
        n["suggestion"] = suggest(n, offers)
    return n


def suggest(n, offers):
    """Podpowiedź zestawu: najpierw dary, potem najtańsze płatne – do pokrycia braku."""
    left = n["remaining"]
    plan = []
    for o in sorted([o for o in offers if o["status"] == "oczekuje"], key=lambda o: (o["kind"] != "dar", o["unit_price"])):
        if left <= 0:
            break
        take = min(o["qty"], left)
        plan.append({"offer_id": o["id"], "firm_name": o["firm_name"], "qty": take, "kind": o["kind"], "unit_price": o["unit_price"]})
        left -= take
    return {"plan": plan, "uncovered": max(0, left), "cost": sum(p["qty"] * p["unit_price"] for p in plan)}


def h_all_offers(conn, user, params, body, query):
    status = (query.get("status") or ["oczekuje"])[0]
    statuses = {"decyzja": ("oczekuje", "kontrpropozycja", "u_skarbnika"), "przyjete": ("przyjeta", "odebrana"),
                "odrzucone": ("odrzucona",)}.get(status, ("oczekuje", "kontrpropozycja", "u_skarbnika"))
    q = f"""SELECT o.* FROM offers o JOIN needs n ON n.id=o.need_id
            WHERE n.gmina_id=? AND o.status IN ({",".join("?" * len(statuses))}) ORDER BY o.created_at DESC"""
    return [enrich_offer(conn, o) for o in rows(conn.execute(q, (user["gmina_id"], *statuses)))]


def h_offer_create(conn, user, params, body, query):
    need = one(conn.execute("SELECT * FROM needs WHERE id=?", (params[0],)))
    if not need or need["status"] != "aktywna":
        raise ApiError(404, "Ta potrzeba nie jest już aktywna")
    qty = int(body.get("qty") or 0)
    remaining = remaining_for(conn, need["id"])
    if qty <= 0 or qty > remaining:
        raise ApiError(400, f"Możesz zaoferować od 1 do {remaining} {need['unit']}")
    if qty < need["min_qty"] and qty < remaining:
        raise ApiError(400, f"Minimalna ilość w ofercie to {need['min_qty']} {need['unit']}")
    kind = body.get("kind")
    if kind not in ("dar", "platna"):
        raise ApiError(400, "Wybierz: dar albo sprzedaż")
    price = float(body.get("unit_price") or 0) if kind == "platna" else 0
    if kind == "platna" and price <= 0:
        raise ApiError(400, "Podaj cenę za jednostkę")
    slot_id = body.get("slot_id")
    if slot_id:
        s = one(conn.execute(
            "SELECT capacity, (SELECT COUNT(*) FROM offers WHERE slot_id=slots.id AND status!='odrzucona') used FROM slots WHERE id=?",
            (slot_id,)))
        if s and s["used"] >= s["capacity"]:
            raise ApiError(409, "To okienko dostaw jest już pełne – wybierz inne")
    cur = conn.execute(
        "INSERT INTO offers (need_id,firm_id,qty,kind,unit_price,with_delivery,slot_id,status,created_at) VALUES (?,?,?,?,?,?,?,'oczekuje',?)",
        (need["id"], user["firm_id"], qty, kind, price, 1 if body.get("with_delivery", True) else 0, slot_id, now()),
    )
    firm = one(conn.execute("SELECT name FROM firms WHERE id=?", (user["firm_id"],)))
    desc = f"{firm['name']}: " + ("dar" if kind == "dar" else f"{price:.0f} zł/{need['unit']}") + f", {qty} {need['unit']}"
    log(conn, user, "oferta_zlozona", desc, need["id"], cur.lastrowid)
    return enrich_offer(conn, get_offer(conn, cur.lastrowid))


def h_offer_accept(conn, user, params, body, query):
    o = get_offer(conn, int(params[0]))
    if o["status"] != "oczekuje":
        raise ApiError(409, "Tę ofertę już rozpatrzono")
    if o["kind"] == "platna":
        pending_gifts = conn.execute(
            "SELECT COUNT(*) FROM offers WHERE need_id=? AND kind='dar' AND status='oczekuje'", (o["need_id"],)).fetchone()[0]
        if pending_gifts:
            raise ApiError(409, "Najpierw rozpatrz oferty darów – dopiero potem zakupy")
    remaining = remaining_for(conn, o["need_id"])
    qty = int(body.get("qty") or min(o["qty"], remaining))
    if qty <= 0 or qty > o["qty"] or qty > remaining:
        raise ApiError(400, f"Możesz przyjąć od 1 do {min(o['qty'], remaining)} szt.")
    conn.execute("UPDATE offers SET accepted_qty=?, final_price=COALESCE(final_price, unit_price), accepted_by=? WHERE id=?",
                 (qty, user["id"], o["id"]))
    part = " (część oferty)" if qty < o["qty"] else ""
    log(conn, user, "oferta_przyjeta", f"Przyjęto {qty} z {o['qty']} szt.{part}", o["need_id"], o["id"])
    if o["kind"] == "dar":
        finalize(conn, user, get_offer(conn, o["id"]))
    else:
        go_to_approval(conn, user, o)
    return enrich_offer(conn, get_offer(conn, o["id"]))


def h_offer_reject(conn, user, params, body, query):
    o = get_offer(conn, int(params[0]))
    if o["status"] not in ("oczekuje", "kontrpropozycja"):
        raise ApiError(409, "Tej oferty nie można już odrzucić")
    reason = body.get("reason") or "inna oferta korzystniejsza"
    conn.execute("UPDATE offers SET status='odrzucona', reject_reason=? WHERE id=?", (reason, o["id"]))
    log(conn, user, "oferta_odrzucona", f"Powód: {reason}", o["need_id"], o["id"])
    return enrich_offer(conn, get_offer(conn, o["id"]))


def h_offer_counter(conn, user, params, body, query):
    o = get_offer(conn, int(params[0]))
    if o["kind"] != "platna" or o["status"] != "oczekuje":
        raise ApiError(409, "Kontrpropozycja możliwa tylko dla oczekującej oferty płatnej")
    if o["counter_used"]:
        raise ApiError(409, "Kontrpropozycja dla tej oferty była już wysłana (tylko jedna runda)")
    price = float(body.get("price") or 0)
    if price <= 0 or price >= o["unit_price"]:
        raise ApiError(400, "Podaj cenę niższą niż w ofercie")
    conn.execute("UPDATE offers SET status='kontrpropozycja', counter_price=?, counter_until=?, counter_used=1 WHERE id=?",
                 (price, now() + COUNTER_SECONDS, o["id"]))
    firm = one(conn.execute("SELECT phone FROM firms WHERE id=?", (o["firm_id"],)))
    sms(conn, firm["phone"], f"CrisisMatch: gmina proponuje {price:.0f} zl/szt. zamiast {o['unit_price']:.0f} zl ({ref_no(conn, o['id'])}). "
                             f"Odpowiedz w 15 min w aplikacji lub SMS: TAK {o['id']} / NIE {o['id']}.")
    log(conn, user, "kontrpropozycja", f"{o['unit_price']:.0f} → {price:.0f} zł/szt.", o["need_id"], o["id"])
    return enrich_offer(conn, get_offer(conn, o["id"]))


def respond_counter(conn, user, o, accept):
    if o["status"] != "kontrpropozycja":
        raise ApiError(409, "Ta kontrpropozycja nie jest już aktualna")
    if accept:
        remaining = remaining_for(conn, o["need_id"])
        qty = min(o["qty"], remaining)
        if qty <= 0:
            raise ApiError(409, "Potrzeba jest już w pełni pokryta")
        conn.execute("UPDATE offers SET final_price=counter_price, accepted_qty=? WHERE id=?", (qty, o["id"]))
        log(conn, user, "kontrpropozycja_przyjeta", f"Firma przyjęła {o['counter_price']:.0f} zł/szt.", o["need_id"], o["id"])
        go_to_approval(conn, user, o)
    else:
        conn.execute("UPDATE offers SET status='oczekuje', counter_price=NULL WHERE id=?", (o["id"],))
        log(conn, user, "kontrpropozycja_odrzucona", "Firma podtrzymuje pierwotną cenę", o["need_id"], o["id"])


def h_offer_respond(conn, user, params, body, query):
    o = get_offer(conn, int(params[0]))
    if o["firm_id"] != user["firm_id"]:
        raise ApiError(403, "To nie jest Twoja oferta")
    respond_counter(conn, user, o, bool(body.get("accept")))
    return enrich_offer(conn, get_offer(conn, o["id"]))


def h_my_offers(conn, user, *_):
    offers = rows(conn.execute("SELECT * FROM offers WHERE firm_id=? ORDER BY created_at DESC", (user["firm_id"],)))
    out = []
    for o in offers:
        o = enrich_offer(conn, o)
        g = gmina_of_offer(conn, o["id"])
        o["gmina_name"], o["point_name"], o["point_address"], o["contact"] = (
            g["name"], g["point_name"], g["point_address"], f"{g['contact_name']} · {g['contact_phone']}")
        out.append(o)
    return out


def h_treasurer_pending(conn, user, *_):
    q = """SELECT o.* FROM offers o JOIN needs n ON n.id=o.need_id WHERE n.gmina_id=? AND o.status='u_skarbnika'"""
    out = []
    g = one(conn.execute("SELECT * FROM gminy WHERE id=?", (user["gmina_id"],)))
    spent = conn.execute(
        """SELECT COALESCE(SUM(o.accepted_qty*o.final_price),0) FROM offers o JOIN needs n ON n.id=o.need_id
           WHERE n.gmina_id=? AND o.kind='platna' AND o.status IN ('przyjeta','odebrana')""", (user["gmina_id"],)).fetchone()[0]
    for o in rows(conn.execute(q, (user["gmina_id"],))):
        o = enrich_offer(conn, o)
        n = one(conn.execute("SELECT * FROM needs WHERE id=?", (o["need_id"],)))
        all_offers = conn.execute("SELECT COUNT(*) FROM offers WHERE need_id=?", (n["id"],)).fetchone()[0]
        gifts = conn.execute("SELECT COALESCE(SUM(accepted_qty),0) FROM offers WHERE need_id=? AND kind='dar' AND status IN ('przyjeta','odebrana')",
                             (n["id"],)).fetchone()[0]
        accepted_ev = one(conn.execute(
            "SELECT e.ts, u.name FROM events e LEFT JOIN users u ON u.id=e.user_id WHERE e.offer_id=? AND e.type IN ('oferta_przyjeta','kontrpropozycja_przyjeta') ORDER BY e.ts DESC LIMIT 1",
            (o["id"],)))
        o["checks"] = [
            {"label": "Budżet kryzysowy", "ok": True, "text": f"wydano dotąd {zl(spent)} zł"},
            {"label": "Tryb zakupu", "ok": o["value"] < PZP_THRESHOLD,
             "text": "poniżej 170 000 zł → regulamin gminy" if o["value"] < PZP_THRESHOLD else "od 170 000 zł → tryb Pzp, wymagane uzasadnienie"},
            {"label": "Konkurencja", "ok": all_offers >= 2, "text": f"{all_offers} oferty, dary: {gifts} {n['unit']}"},
            {"label": "Cena vs przed kryzysem", "ok": (o["final_price"] or 0) <= (n["ref_price"] or 0) * PRICE_ALERT,
             "text": f"{(o['final_price'] or 0):.0f} zł vs {(n['ref_price'] or 0):.0f} zł"},
            {"label": "Dostawca", "ok": bool(o["firm_verified"]), "text": "KRS · VAT czynny · biała lista" if o["firm_verified"] else "niezweryfikowany!"},
        ]
        o["accepted_by_name"] = accepted_ev["name"] if accepted_ev else None
        o["accepted_at"] = accepted_ev["ts"] if accepted_ev else None
        o["classification"] = "Dział 754 · Rozdział 75421 Zarządzanie kryzysowe · § 4210 zakup materiałów i wyposażenia"
        out.append(o)
    return {"items": out, "approval_limit": g["approval_limit"]}


def h_approve(conn, user, params, body, query):
    o = get_offer(conn, int(params[0]))
    if o["status"] != "u_skarbnika":
        raise ApiError(409, "Ta oferta nie czeka na akceptację")
    conn.execute("UPDATE offers SET approved_by=? WHERE id=?", (user["id"], o["id"]))
    log(conn, user, "kontrasygnata", f"Skarbnik zaakceptował wydatek {o['accepted_qty'] * o['final_price']:.0f} zł", o["need_id"], o["id"])
    finalize(conn, user, get_offer(conn, o["id"]))
    return enrich_offer(conn, get_offer(conn, o["id"]))


def h_deny(conn, user, params, body, query):
    o = get_offer(conn, int(params[0]))
    if o["status"] != "u_skarbnika":
        raise ApiError(409, "Ta oferta nie czeka na akceptację")
    comment = body.get("comment") or "brak uzasadnienia"
    conn.execute("UPDATE offers SET status='odrzucona', reject_reason=? WHERE id=?", (f"skarbnik: {comment}", o["id"]))
    log(conn, user, "skarbnik_odrzucil", comment, o["need_id"], o["id"])
    return enrich_offer(conn, get_offer(conn, o["id"]))


def h_transport(conn, user, params, body, query):
    if user["role"] == "przewoznik":
        q = "SELECT * FROM transport_orders WHERE status='szukamy' OR carrier_id=? ORDER BY created_at DESC"
        orders = rows(conn.execute(q, (user["firm_id"],)))
    else:
        q = """SELECT t.* FROM transport_orders t JOIN offers o ON o.id=t.offer_id JOIN needs n ON n.id=o.need_id
               WHERE n.gmina_id=? ORDER BY t.created_at DESC"""
        orders = rows(conn.execute(q, (user["gmina_id"],)))
    out = []
    for t in orders:
        o = enrich_offer(conn, get_offer(conn, t["offer_id"]))
        g = gmina_of_offer(conn, o["id"])
        t["offer"] = o
        t["from"] = f"{o['firm_name']}, {o['firm_city']}"
        t["to"] = f"{g['point_name']}, {g['point_address']}"
        t["ref_no"] = o["ref_no"]
        t["bids"] = rows(conn.execute(
            "SELECT b.*, f.name AS carrier_name FROM transport_bids b JOIN firms f ON f.id=b.carrier_id WHERE order_id=? ORDER BY price",
            (t["id"],)))
        t["carrier_name"] = one(conn.execute("SELECT name FROM firms WHERE id=?", (t["carrier_id"],)))["name"] if t["carrier_id"] else None
        t["my_bid"] = next((b for b in t["bids"] if b["carrier_id"] == user.get("firm_id")), None)
        out.append(t)
    return out


def h_bid(conn, user, params, body, query):
    t = one(conn.execute("SELECT * FROM transport_orders WHERE id=?", (params[0],)))
    if not t or t["status"] != "szukamy":
        raise ApiError(409, "To zlecenie jest już przydzielone")
    price = 0 if body.get("free") else float(body.get("price") or 0)
    if not body.get("free") and price <= 0:
        raise ApiError(400, "Podaj cenę za kurs albo wybierz „za darmo”")
    conn.execute("DELETE FROM transport_bids WHERE order_id=? AND carrier_id=?", (t["id"], user["firm_id"]))
    conn.execute("INSERT INTO transport_bids (order_id,carrier_id,price,created_at) VALUES (?,?,?,?)",
                 (t["id"], user["firm_id"], price, now()))
    o = get_offer(conn, t["offer_id"])
    log(conn, user, "oferta_transportu", "za darmo" if price == 0 else f"{price:.0f} zł za kurs", o["need_id"], o["id"])
    return {"ok": True}


def h_choose_bid(conn, user, params, body, query):
    b = one(conn.execute("SELECT * FROM transport_bids WHERE id=?", (params[0],)))
    if not b:
        raise ApiError(404, "Nie ma takiej oferty transportu")
    t = one(conn.execute("SELECT * FROM transport_orders WHERE id=?", (b["order_id"],)))
    if t["status"] != "szukamy":
        raise ApiError(409, "Przewoźnik już wybrany")
    conn.execute("UPDATE transport_orders SET status='przypisane', carrier_id=?, price=? WHERE id=?", (b["carrier_id"], b["price"], t["id"]))
    carrier = one(conn.execute("SELECT name, phone FROM firms WHERE id=?", (b["carrier_id"],)))
    o = get_offer(conn, t["offer_id"])
    sms(conn, carrier["phone"], f"CrisisMatch: kurs {ref_no(conn, o['id'])} przydzielony Tobie. Szczegoly w aplikacji.")
    log(conn, user, "przewoznik_wybrany", f"{carrier['name']} – " + ("za darmo" if b["price"] == 0 else f"{b['price']:.0f} zł"),
        o["need_id"], o["id"])
    return {"ok": True}


def h_point_deliveries(conn, user, *_):
    slots = rows(conn.execute("SELECT * FROM slots WHERE gmina_id=? ORDER BY id", (user["gmina_id"],)))
    q = """SELECT o.* FROM offers o JOIN needs n ON n.id=o.need_id
           WHERE n.gmina_id=? AND o.status IN ('przyjeta','odebrana') ORDER BY o.slot_id, o.id"""
    offers = [enrich_offer(conn, o) for o in rows(conn.execute(q, (user["gmina_id"],)))]
    for s in slots:
        s["deliveries"] = [o for o in offers if o["slot_id"] == s["id"]]
    unslotted = [o for o in offers if not o["slot_id"]]
    if unslotted:
        slots.append({"id": None, "label": "bez okienka", "capacity": 0, "deliveries": unslotted})
    return slots


def receive(conn, user, o, qty=None, note=None):
    if o["status"] != "przyjeta":
        raise ApiError(409, "Ta dostawa nie czeka na odbiór")
    qty = int(qty) if qty not in (None, "") else o["accepted_qty"]
    qty = max(0, min(qty, o["accepted_qty"]))
    conn.execute("UPDATE offers SET status='odebrana', received_qty=?, received_note=?, received_at=?, accepted_qty=? WHERE id=?",
                 (qty, note, now(), qty, o["id"]))
    conn.execute("UPDATE transport_orders SET status='dostarczone' WHERE offer_id=?", (o["id"],))
    extra = f" (zgłoszono: {note})" if note else ""
    log(conn, user, "odebrano", f"Odebrano {qty} z {o['accepted_qty']} szt.{extra}", o["need_id"], o["id"])


def h_receive(conn, user, params, body, query):
    o = get_offer(conn, int(params[0]))
    receive(conn, user, o, body.get("qty"), body.get("note"))
    return enrich_offer(conn, get_offer(conn, o["id"]))


def h_sms_incoming(conn, user, params, body, query):
    """Kanał zapasowy bez internetu: „ODEBRANO 0147”, „TAK 3”, „NIE 3”."""
    phone = (body.get("phone") or "").replace(" ", "")
    text = (body.get("text") or "").strip().upper()
    sms(conn, phone, text, "in")
    m = re.match(r"^(ODEBRANO|TAK|NIE)\s+0*(\d+)$", text)
    if not m:
        sms(conn, phone, "CrisisMatch: nie rozumiem. Uzyj: ODEBRANO <nr>, TAK <nr> lub NIE <nr>.")
        return {"ok": False, "reply": "Nieznana komenda"}
    cmd, oid = m.group(1), int(m.group(2))
    sender = one(conn.execute("SELECT * FROM users WHERE REPLACE(phone,' ','')=?", (phone,)))
    if not sender:
        sms(conn, phone, "CrisisMatch: numer nie jest przypisany do konta.")
        return {"ok": False, "reply": "Nieznany numer"}
    o = get_offer(conn, oid)
    if cmd == "ODEBRANO":
        if sender["role"] not in ("punkt", "gmina"):
            raise ApiError(403, "Tylko punkt odbioru może potwierdzić odbiór")
        receive(conn, sender, o, note="potwierdzenie SMS")
        reply = f"CrisisMatch: potwierdzono odbior {ref_no(conn, oid)}."
    else:
        if sender["firm_id"] != o["firm_id"]:
            raise ApiError(403, "To nie jest oferta tej firmy")
        respond_counter(conn, sender, o, cmd == "TAK")
        reply = f"CrisisMatch: odpowiedz zapisana ({ref_no(conn, oid)})."
    sms(conn, phone, reply)
    return {"ok": True, "reply": reply}


def h_sms_outbox(conn, user, params, body, query):
    return rows(conn.execute("SELECT * FROM sms_outbox ORDER BY id DESC LIMIT 40"))


def h_protocol(conn, user, params, body, query):
    n = one(conn.execute("SELECT * FROM needs WHERE id=?", (params[0],)))
    if not n:
        raise ApiError(404, "Nie ma takiej potrzeby")
    g = one(conn.execute("SELECT * FROM gminy WHERE id=?", (n["gmina_id"],)))
    offers = [enrich_offer(conn, o) for o in rows(conn.execute("SELECT * FROM offers WHERE need_id=? ORDER BY created_at", (n["id"],)))]
    events = rows(conn.execute(
        "SELECT e.*, u.name AS user_name, u.role AS user_role FROM events e LEFT JOIN users u ON u.id=e.user_id WHERE need_id=? ORDER BY ts",
        (n["id"],)))
    accepted = [o for o in offers if o["status"] in ACTIVE]
    gifts = [o for o in accepted if o["kind"] == "dar"]
    paid = [o for o in accepted if o["kind"] == "platna"]
    total = sum(o["accepted_qty"] * (o["final_price"] or 0) for o in paid)
    if total < PZP_THRESHOLD:
        basis = (f"Wartość zakupów {zl(total)} zł netto – poniżej progu stosowania Pzp ({zl(PZP_THRESHOLD)} zł netto). "
                 "Zastosowano regulamin zamówień gminy: zapytanie do wielu wykonawców przez platformę, "
                 "porównanie ofert i negocjacja ceny.")
    else:
        basis = (f"Wartość zakupów {zl(total)} zł netto – od progu Pzp. Wymagany tryb Pzp (np. art. 214 ust. 1 pkt 5 w zw. z art. 305 pkt 1) "
                 "i uzasadnienie oparte na faktach: data zdarzenia, skutki, dlaczego nie można czekać.")
    reasons = []
    if gifts:
        reasons.append(f"Najpierw przyjęto dary ({sum(o['accepted_qty'] for o in gifts)} {n['unit']}: "
                       + ", ".join(o["firm_name"] for o in gifts) + ").")
    for o in sorted(paid, key=lambda o: o["final_price"]):
        neg = f" po negocjacji z {o['unit_price']:.0f} zł" if o["final_price"] != o["unit_price"] else ""
        reasons.append(f"Następnie {o['firm_name']} – {o['accepted_qty']} {n['unit']} po {o['final_price']:.0f} zł{neg}.")
    for o in [o for o in offers if o["status"] == "odrzucona"]:
        reasons.append(f"Oferta {o['firm_name']} odrzucona: {o['reject_reason']}.")
    left = n["qty"] - sum(o["accepted_qty"] for o in accepted)
    if left > 0:
        reasons.append(f"Pozostało do pokrycia: {left} {n['unit']} – zbieranie ofert trwa.")
    return {
        "title": "PROTOKÓŁ Z SZYBKIEGO ZAPYTANIA OFERTOWEGO (SYTUACJA KRYZYSOWA)",
        "number": f"CM/{g['code']}/2026/P{n['id']:03d}",
        "gmina": g["name"],
        "generated_at": now(),
        "subject": f"{n['name']} – {n['qty']} {n['unit']}, dostawa do: {g['point_name']}, {g['point_address']} ({n['deadline']}).",
        "basis": basis,
        "offers": offers,
        "reasons": reasons,
        "verification": ", ".join(sorted({o["firm_name"] for o in accepted if o["firm_verified"]})) or "—",
        "events": events,
        "total_paid": total,
    }


def h_stats(conn, user, *_):
    gid = user["gmina_id"]
    base = """FROM offers o JOIN needs n ON n.id=o.need_id WHERE n.gmina_id=?"""
    delivered = conn.execute(f"SELECT COUNT(*) {base} AND o.status='odebrana'", (gid,)).fetchone()[0]
    gifts = conn.execute(f"SELECT COUNT(*), COALESCE(SUM(o.accepted_qty*COALESCE(n.ref_price,0)),0) {base} AND o.kind='dar' AND o.status='odebrana'",
                         (gid,)).fetchone()
    paid = conn.execute(f"SELECT COUNT(*), COALESCE(SUM(o.accepted_qty*o.final_price),0) {base} AND o.kind='platna' AND o.status IN ('przyjeta','odebrana')",
                        (gid,)).fetchone()
    cats = rows(conn.execute(
        f"""SELECT n.category,
                   COALESCE(SUM(CASE WHEN o.kind='dar' THEN o.accepted_qty*COALESCE(n.ref_price,0) END),0) AS dary,
                   COALESCE(SUM(CASE WHEN o.kind='platna' THEN o.accepted_qty*o.final_price END),0) AS zakupy
            {base} AND o.status IN ('przyjeta','odebrana') GROUP BY n.category ORDER BY n.category""", (gid,)))
    recent = [enrich_offer(conn, o) for o in rows(conn.execute(
        f"SELECT o.* {base} AND o.status='odebrana' ORDER BY o.received_at DESC LIMIT 8", (gid,)))]
    return {"delivered": delivered, "gifts_count": gifts[0], "gifts_value": gifts[1], "paid_count": paid[0], "paid_value": paid[1],
            "categories": cats, "recent": recent}


def h_firms(conn, user, *_):
    out = rows(conn.execute("SELECT * FROM firms ORDER BY is_carrier, distance_km"))
    for f in out:
        f["deliveries"] = conn.execute("SELECT COUNT(*) FROM offers WHERE firm_id=? AND status='odebrana'", (f["id"],)).fetchone()[0]
    return out


def h_firm_profile_update(conn, user, params, body, query):
    conn.execute("UPDATE firms SET categories=?, distance_km=?, readiness=? WHERE id=?",
                 (body.get("categories", ""), int(body.get("distance_km") or 0), body.get("readiness", ""), user["firm_id"]))
    return one(conn.execute("SELECT * FROM firms WHERE id=?", (user["firm_id"],)))


def h_events(conn, user, params, body, query):
    return rows(conn.execute(
        """SELECT e.*, u.name AS user_name FROM events e LEFT JOIN users u ON u.id=e.user_id
           ORDER BY e.id DESC LIMIT 30"""))


GMINA = ("gmina", "skarbnik")
ROUTES = [
    ("POST", r"/api/login", h_login, None),
    ("GET", r"/api/me", h_me, "any"),
    ("GET", r"/api/public/gminy/(\d+)", h_public_gmina, None),
    ("GET", r"/api/needs", h_needs, GMINA),
    ("POST", r"/api/needs", h_need_create, ("gmina",)),
    ("GET", r"/api/needs/(\d+)", h_need_detail, "any"),
    ("GET", r"/api/needs/(\d+)/protocol", h_protocol, GMINA),
    ("POST", r"/api/needs/(\d+)/offers", h_offer_create, ("firma",)),
    ("GET", r"/api/offers", h_all_offers, GMINA),
    ("POST", r"/api/offers/(\d+)/accept", h_offer_accept, ("gmina",)),
    ("POST", r"/api/offers/(\d+)/reject", h_offer_reject, ("gmina",)),
    ("POST", r"/api/offers/(\d+)/counter", h_offer_counter, ("gmina",)),
    ("POST", r"/api/offers/(\d+)/respond", h_offer_respond, ("firma",)),
    ("POST", r"/api/offers/(\d+)/approve", h_approve, ("skarbnik",)),
    ("POST", r"/api/offers/(\d+)/deny", h_deny, ("skarbnik",)),
    ("POST", r"/api/offers/(\d+)/receive", h_receive, ("punkt", "gmina")),
    ("GET", r"/api/my/offers", h_my_offers, ("firma",)),
    ("PUT", r"/api/my/firm", h_firm_profile_update, ("firma",)),
    ("GET", r"/api/treasurer", h_treasurer_pending, ("skarbnik",)),
    ("GET", r"/api/transport", h_transport, ("gmina", "przewoznik")),
    ("POST", r"/api/transport/(\d+)/bids", h_bid, ("przewoznik",)),
    ("POST", r"/api/transport/bids/(\d+)/choose", h_choose_bid, ("gmina",)),
    ("GET", r"/api/point/deliveries", h_point_deliveries, ("punkt", "gmina")),
    ("POST", r"/api/sms/incoming", h_sms_incoming, None),
    ("GET", r"/api/sms/outbox", h_sms_outbox, "any"),
    ("GET", r"/api/stats", h_stats, GMINA),
    ("GET", r"/api/firms", h_firms, GMINA),
    ("GET", r"/api/events", h_events, GMINA),
]


# ---------------------------------------------------------------- serwer HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "CrisisMatch/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.command, self.path))

    def _send(self, status, payload, ctype="application/json; charset=utf-8"):
        data = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self._send(204, b"")

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def _dispatch(self, method):
        url = urlparse(self.path)
        if not url.path.startswith("/api/"):
            return self._static(url.path) if method == "GET" else self._send(404, {"error": "Nie znaleziono"})
        for m, pattern, fn, roles in ROUTES:
            match = re.fullmatch(pattern, url.path)
            if m != method or not match:
                continue
            conn = db.connect()
            try:
                user = self._user(conn)
                if roles and not user:
                    raise ApiError(401, "Zaloguj się")
                if roles not in (None, "any") and user["role"] not in roles:
                    raise ApiError(403, "Brak uprawnień dla tej roli")
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length) or b"{}") if length else {}
                expire_counters(conn)
                result = fn(conn, user, match.groups(), body, parse_qs(url.query))
                conn.commit()
                return self._send(200, result)
            except ApiError as e:
                conn.rollback()
                return self._send(e.status, {"error": e.message})
            except Exception as e:  # noqa: BLE001
                conn.rollback()
                import traceback
                traceback.print_exc()
                return self._send(500, {"error": f"Błąd serwera: {e}"})
            finally:
                conn.close()
        self._send(404, {"error": "Nie ma takiego adresu API"})

    def _user(self, conn):
        auth = self.headers.get("Authorization") or ""
        if not auth.startswith("Bearer "):
            return None
        return one(conn.execute(
            "SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?", (auth[7:],)))

    def _static(self, path):
        root = os.path.abspath(DIST)
        if not os.path.isdir(root):
            return self._send(200, b"<h1>CrisisMatch API</h1><p>Frontend nie jest zbudowany. Uruchom <code>npm run build</code> w folderze frontend "
                                   b"albo <code>npm run dev</code> i otworz http://localhost:5173</p>", "text/html; charset=utf-8")
        file = os.path.abspath(os.path.join(root, path.lstrip("/")))
        if not file.startswith(root) or not os.path.isfile(file):
            file = os.path.join(root, "index.html")
        ctype = mimetypes.guess_type(file)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript",):
            ctype += "; charset=utf-8"
        with open(file, "rb") as f:
            self._send(200, f.read(), ctype)


def main():
    db.init_db(reset="--reset" in sys.argv)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"CrisisMatch działa: http://localhost:{PORT}   (Ctrl+C – stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
