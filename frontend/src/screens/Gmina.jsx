// Panel gminy (referent) i skarbnika.
import React, { useState } from "react";
import { api, post } from "../api.js";
import {
  Badge, Button, Card, Empty, Field, Logo, Modal, OnlinePill, PriceAlert, Progress, STATUS, Segmented, Stat,
  go, hhmm, minLeft, mmss, useAction, useNow, usePoll, zl,
} from "../ui.jsx";

const CATEGORIES = [
  ["Energia", "szt."], ["Osuszanie i pompy", "szt."], ["Sprzątanie", "szt."], ["Woda i żywność", "l"],
  ["Higiena", "opak."], ["Transport", "kurs"], ["Inne", "szt."],
];

export function GminaApp({ user, route, logout }) {
  const [page, id] = route;
  const isSkarbnik = user.role === "skarbnik";
  const [counts] = usePoll(async () => {
    const [offers, transport, tr] = await Promise.all([
      api("/offers?status=decyzja"),
      isSkarbnik ? Promise.resolve([]) : api("/transport"),
      isSkarbnik ? api("/treasurer") : Promise.resolve({ items: [] }),
    ]);
    return {
      oferty: offers.filter((o) => o.status === "oczekuje").length,
      transport: transport.filter((t) => t.status === "szukamy").length,
      akceptacja: tr.items.length,
    };
  }, [], 4000);

  const base = isSkarbnik ? "#/s" : "#/g";
  const menu = isSkarbnik
    ? [["akceptacja", "Do akceptacji", counts?.akceptacja], ["potrzeby", "Potrzeby"], ["dokumenty", "Dokumenty"], ["zrealizowane", "Zrealizowane"]]
    : [["potrzeby", "Potrzeby"], ["oferty", "Oferty", counts?.oferty], ["transport", "Transport", counts?.transport],
       ["dokumenty", "Dokumenty"], ["zrealizowane", "Zrealizowane"], ["dostawcy", "Dostawcy"]];

  let screen;
  if (page === "akceptacja") screen = <Treasurer />;
  else if (page === "potrzeby" && id) screen = <NeedDetail id={id} readOnly={isSkarbnik} base={base} />;
  else if (page === "oferty") screen = <AllOffers base={base} />;
  else if (page === "transport") screen = <Transport />;
  else if (page === "dokumenty") screen = <Documents id={id} base={base} />;
  else if (page === "zrealizowane") screen = <Stats />;
  else if (page === "dostawcy") screen = <Suppliers />;
  else screen = <Needs base={base} readOnly={isSkarbnik} gmina={user.gmina} />;

  return (
    <div className="app">
      <aside className="sidebar">
        <Logo />
        <div className="org">
          <b>{user.gmina?.name}</b>
          <small>{user.name} · {isSkarbnik ? "skarbnik" : "referent"}</small>
        </div>
        {menu.map(([key, label, count]) => (
          <a key={key} href={`${base}/${key}`} className={`item ${page === key || (!page && key === menu[0][0]) ? "on" : ""}`}>
            {label} {count ? <span className="count">{count}</span> : null}
          </a>
        ))}
        <div className="bottom">
          <OnlinePill />
          <button onClick={logout}>Wyloguj</button>
        </div>
      </aside>
      <main className="main">{screen}</main>
    </div>
  );
}

// ---------------------------------------------------------------- G1 Lista potrzeb
function Needs({ base, readOnly, gmina }) {
  const [needs, reload] = usePoll(() => api("/needs"));
  const [adding, setAdding] = useState(false);
  const [qr, setQr] = useState(false);
  useNow();
  const publicUrl = `${window.location.origin}${window.location.pathname}#/publiczna/${gmina?.id || 1}`;
  return (
    <>
      <div className="row between">
        <div>
          <h1>Lista potrzeb</h1>
          <p className="muted">Co gmina potrzebuje teraz – widoczne publicznie dla firm</p>
        </div>
        <div className="row">
          <Button kind="sec" onClick={() => setQr(true)}>Udostępnij listę (QR)</Button>
          {!readOnly && <Button onClick={() => setAdding(true)}>+ Dodaj potrzebę</Button>}
        </div>
      </div>
      <div className="legend">
        <span><i style={{ background: "var(--green)" }} />dary</span>
        <span><i style={{ background: "var(--navy)" }} />zakupy</span>
        <span><i style={{ background: "var(--border)" }} />brakuje</span>
      </div>
      {!needs ? <Empty>Ładowanie…</Empty> : (
        <Card className="tablecard">
          <table>
            <thead><tr><th>Potrzeba</th><th style={{ width: 280 }}>Pokrycie</th><th>Brakuje</th><th>Oferty</th><th>Zbieranie ofert</th></tr></thead>
            <tbody>
              {needs.map((n) => (
                <tr key={n.id} className="click" onClick={() => go(`${base}/potrzeby/${n.id}`)}>
                  <td>
                    <div className="row"><b>{n.name}</b>{n.urgent ? <Badge type="pilne" /> : null}</div>
                    <small>{n.category} · {n.deadline}</small>
                  </td>
                  <td>
                    <Progress dary={n.covered_dary} zakupy={n.covered_zakupy} total={n.qty} />
                    <small>{n.covered_dary + n.covered_zakupy} / {n.qty} {n.unit}</small>
                  </td>
                  <td><b style={{ color: n.remaining ? "var(--orange)" : "var(--green)" }}>{n.remaining ? `${n.remaining} ${n.unit}` : "pokryte ✓"}</b></td>
                  <td>{n.pending_offers ? <span className="badge orange">{n.pending_offers} do decyzji</span> : <small>—</small>}</td>
                  <td><b style={{ color: "var(--orange)" }}>{minLeft(n.seconds_left)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {adding && <NewNeed gmina={gmina} onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
      {qr && (
        <Modal title="Udostępnij listę potrzeb" onClose={() => setQr(false)}>
          <p>Ten link (i kod QR z nim) prowadzi do publicznej listy potrzeb. Firma nie musi instalować aplikacji – otwiera stronę w przeglądarce.</p>
          <div className="note navy" style={{ wordBreak: "break-all" }}>{publicUrl}</div>
          <div className="row">
            <Button onClick={() => navigator.clipboard?.writeText(publicUrl)}>Kopiuj link</Button>
            <Button kind="sec" onClick={() => window.open(publicUrl, "_blank")}>Otwórz stronę publiczną</Button>
          </div>
          <small>Kod QR do druku można wygenerować z tego linku (np. biblioteką „qrcode” – do dodania po hackathonie).</small>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------- G2 Dodaj potrzebę
function NewNeed({ gmina, onClose, onDone }) {
  const [f, setF] = useState({ category: "Osuszanie i pompy", unit: "szt.", name: "", qty: "", min_qty: "", max_price: "", ref_price: "",
    deadline: "dziś do 20:00", urgent: true, collect_minutes: 30, dont_bring: gmina?.dont_bring || "" });
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? (e.target.type === "checkbox" ? e.target.checked : e.target.value) : e });
  const act = useAction();
  const submit = async (e) => {
    e.preventDefault();
    if (await act(() => post("/needs", f), "Potrzeba opublikowana – firmy z kategorii dostały SMS")) onDone();
  };
  return (
    <Modal title="Dodaj potrzebę" onClose={onClose} width={620}>
      <form className="col" onSubmit={submit}>
        <div className="grid g2">
          <Field label="Kategoria">
            <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value, unit: CATEGORIES.find((c) => c[0] === e.target.value)[1] })}>
              {CATEGORIES.map(([c]) => <option key={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="Co dokładnie?"><input required value={f.name} onChange={set("name")} placeholder="np. Osuszacze powietrza" /></Field>
          <Field label="Ilość"><input required type="number" min="1" value={f.qty} onChange={set("qty")} /></Field>
          <Field label="Jednostka"><input value={f.unit} onChange={set("unit")} /></Field>
          <Field label="Minimalna ilość w ofercie" hint="żeby nie było 20 dostaw po 1 sztuce"><input type="number" min="1" value={f.min_qty} onChange={set("min_qty")} /></Field>
          <Field label="Termin dostawy"><input value={f.deadline} onChange={set("deadline")} /></Field>
          <Field label="Maks. cena za jednostkę (zł)" hint="oferty powyżej – ostrzeżenie"><input type="number" value={f.max_price} onChange={set("max_price")} /></Field>
          <Field label="Średnia cena sprzed kryzysu (zł)" hint="do plakietki „Uwaga cena”"><input type="number" value={f.ref_price} onChange={set("ref_price")} /></Field>
          <Field label="Czas zbierania ofert">
            <select value={f.collect_minutes} onChange={set("collect_minutes")}>
              {[15, 30, 60, 120, 240].map((m) => <option key={m} value={m}>{m} min</option>)}
            </select>
          </Field>
          <Field label="Pilne?"><label className="row"><input type="checkbox" style={{ width: "auto" }} checked={f.urgent} onChange={set("urgent")} /> tak, oznacz jako pilne</label></Field>
        </div>
        <Field label="Czego NIE przywozić (widoczne publicznie)"><input value={f.dont_bring} onChange={set("dont_bring")} /></Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <Button kind="sec" type="button" onClick={onClose}>Anuluj</Button>
          <Button type="submit">Opublikuj</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- G3 Oferty do potrzeby
function NeedDetail({ id, readOnly, base }) {
  const [n, reload] = usePoll(() => api(`/needs/${id}`), [id]);
  const [partial, setPartial] = useState(null);
  const [counter, setCounter] = useState(null);
  const act = useAction();
  useNow();
  if (!n) return <Empty>Ładowanie…</Empty>;
  const pendingGifts = n.offers.some((o) => o.kind === "dar" && o.status === "oczekuje");
  const doAccept = async (o, qty) => {
    const r = await act(() => post(`/offers/${o.id}/accept`, qty ? { qty } : {}));
    if (r) {
      act(async () => r, r.status === "u_skarbnika" ? "Przyjęto – wydatek czeka na kontrasygnatę skarbnika" : "Oferta przyjęta – firma dostała SMS");
      setPartial(null);
      reload();
    }
  };
  const reject = async (o) => {
    const reason = window.prompt("Powód odrzucenia (trafi do protokołu):", o.price_alert ? `cena +${o.price_vs_ref_pct}% wobec ceny sprzed kryzysu` : "wybrano korzystniejszą ofertę");
    if (reason !== null && (await act(() => post(`/offers/${o.id}/reject`, { reason }), "Oferta odrzucona"))) reload();
  };
  return (
    <>
      <a href={`${base}/potrzeby`} className="noprint">‹ Lista potrzeb</a>
      <div className="row between">
        <div>
          <div className="row"><h1>{n.name}</h1>{n.urgent ? <Badge type="pilne" /> : null}</div>
          <p className="muted">{n.category} · potrzeba {n.qty} {n.unit} · {n.deadline} · zbieranie ofert: <b style={{ color: "var(--orange)" }}>{minLeft(n.seconds_left)}</b></p>
        </div>
        <Button kind="sec" onClick={() => go(`${base}/dokumenty/${n.id}`)}>Generuj dokumenty</Button>
      </div>
      <Card>
        <div className="row between">
          <b>Pokrycie: {n.covered_dary + n.covered_zakupy} / {n.qty} {n.unit}</b>
          <span className="legend"><span><i style={{ background: "var(--green)" }} />dary {n.covered_dary}</span><span><i style={{ background: "var(--navy)" }} />zakupy {n.covered_zakupy}</span><span><i style={{ background: "var(--border)" }} />brakuje {n.remaining}</span></span>
        </div>
        <Progress dary={n.covered_dary} zakupy={n.covered_zakupy} total={n.qty} height={12} />
      </Card>
      {n.suggestion?.plan?.length > 0 && !readOnly && (
        <div className="note navy">
          <b>Podpowiedź systemu:</b>{" "}
          {n.suggestion.plan.map((p) => `${p.firm_name} ${p.qty} ${n.unit} (${p.kind === "dar" ? "dar" : zl(p.unit_price) + "/szt."})`).join(" + ")}
          {" "}= koszt {zl(n.suggestion.cost)}{n.suggestion.uncovered ? `, nadal brakuje ${n.suggestion.uncovered}` : ""}. Najpierw dary, potem najtańsze.
        </div>
      )}
      {pendingGifts && !readOnly && <div className="note">Najpierw rozpatrz oferty darów – oferty płatne odblokują się po decyzji o darach.</div>}
      <div className="col">
        {n.offers.length === 0 && <Empty>Brak ofert. Udostępnij listę (QR), żeby firmy mogły odpowiedzieć.</Empty>}
        {n.offers.map((o) => (
          <Card key={o.id} className={o.status === "kontrpropozycja" ? "warn" : ""}>
            <div className="row between">
              <div className="col" style={{ gap: 4 }}>
                <div className="row wrap">
                  <b style={{ fontSize: 16 }}>{o.firm_name}</b>
                  {o.firm_verified ? <Badge type="wer" /> : <Badge color="yellow">w trakcie weryfikacji</Badge>}
                  <Badge type={o.kind} />
                  {!o.with_delivery && <Badge type="transport">Bez dostawy → transport</Badge>}
                  {o.price_alert && <PriceAlert pct={o.price_vs_ref_pct} />}
                </div>
                <small>
                  {o.qty} {o.unit} ({Math.round((o.qty / n.qty) * 100)}% potrzeby) · {o.kind === "dar" ? "za darmo" : `${zl(o.unit_price)} / ${o.unit}`}
                  {o.final_price && o.final_price !== o.unit_price ? ` → po negocjacji ${zl(o.final_price)}` : ""} · okienko: {o.slot_label || "—"} · {o.ref_no}
                </small>
              </div>
              <div className="row">
                <Badge color={STATUS[o.status][1]}>{STATUS[o.status][0]}{o.accepted_qty && o.accepted_qty !== o.qty ? ` (${o.accepted_qty} szt.)` : ""}</Badge>
                {o.status === "kontrpropozycja" && <Badge color="yellow">{zl(o.counter_price)} · {mmss(o.counter_seconds_left)}</Badge>}
              </div>
            </div>
            {o.status === "oczekuje" && !readOnly && (
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <Button kind="danger" small onClick={() => reject(o)}>Odrzuć</Button>
                <Button kind="sec" small disabled={o.kind === "platna" && pendingGifts} onClick={() => setPartial(o)}>Przyjmij część</Button>
                {o.kind === "platna" && !o.counter_used && <Button kind="sec" small disabled={pendingGifts} onClick={() => setCounter(o)}>Negocjuj</Button>}
                <Button kind={o.kind === "dar" ? "ok" : "main"} small disabled={o.kind === "platna" && pendingGifts} onClick={() => doAccept(o)}>
                  Przyjmij {Math.min(o.qty, n.remaining)} {o.unit}
                </Button>
              </div>
            )}
          </Card>
        ))}
      </div>
      {partial && (
        <PartialModal offer={partial} max={Math.min(partial.qty, n.remaining)} onClose={() => setPartial(null)} onAccept={(q) => doAccept(partial, q)} />
      )}
      {counter && <CounterModal offer={counter} onClose={() => setCounter(null)} onDone={() => { setCounter(null); reload(); }} />}
    </>
  );
}

function PartialModal({ offer, max, onClose, onAccept }) {
  const [q, setQ] = useState(max);
  return (
    <Modal title="Przyjmij część oferty" onClose={onClose}>
      <p>{offer.firm_name} oferuje {offer.qty} {offer.unit}. Ile przyjmujesz? Reszta oferty wygaśnie, a firma dostanie informację.</p>
      <Field label={`Ilość (1–${max})`}><input type="number" min="1" max={max} value={q} onChange={(e) => setQ(e.target.value)} /></Field>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button kind="sec" onClick={onClose}>Anuluj</Button>
        <Button onClick={() => onAccept(Number(q))}>Przyjmij {q} {offer.unit}</Button>
      </div>
    </Modal>
  );
}

// G4 Negocjacja – jedna kontrpropozycja, firma ma 15 minut
function CounterModal({ offer, onClose, onDone }) {
  const [price, setPrice] = useState(Math.round(Math.max(offer.ref_price || 0, offer.unit_price * 0.75)));
  const act = useAction();
  const send = async () => {
    if (await act(() => post(`/offers/${offer.id}/counter`, { price: Number(price) }), "Kontrpropozycja wysłana – firma ma 15 minut")) onDone();
  };
  return (
    <Modal title="Negocjuj cenę" onClose={onClose}>
      <p>{offer.firm_name} · {offer.qty} {offer.unit}. Możesz wysłać <b>jedną</b> kontrpropozycję – to nie licytacja.</p>
      <div className="grid g3">
        <Stat value={zl(offer.unit_price)} label="cena firmy" />
        <Stat value={zl(offer.ref_price)} label="średnio przed kryzysem" color="green" />
        <Stat value={zl(price * offer.qty)} label="razem po zmianie" color="navy" />
      </div>
      <Field label="Twoja cena za jednostkę (zł)"><input type="number" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
      <div className="note">Firma ma 15 minut na odpowiedź (w aplikacji albo SMS: TAK/NIE). Bez odpowiedzi oferta wraca do pierwotnej ceny.</div>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button kind="sec" onClick={onClose}>Anuluj</Button>
        <Button onClick={send}>Wyślij kontrpropozycję</Button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- G8 Wszystkie oferty
function AllOffers({ base }) {
  const [filter, setFilter] = useState("decyzja");
  const [offers] = usePoll(() => api(`/offers?status=${filter}`), [filter]);
  return (
    <>
      <div className="row between">
        <div><h1>Oferty</h1><p className="muted">Wszystkie oferty ze wszystkich potrzeb</p></div>
        <div className="chips">
          {[["decyzja", "Do decyzji"], ["przyjete", "Przyjęte"], ["odrzucone", "Odrzucone"]].map(([k, l]) => (
            <button key={k} className={`chip ${filter === k ? "on" : ""}`} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
      </div>
      {!offers ? <Empty>Ładowanie…</Empty> : offers.length === 0 ? <Empty>Brak ofert w tej grupie.</Empty> : (
        <Card className="tablecard">
          <table>
            <thead><tr><th>Potrzeba</th><th>Firma</th><th>Ilość</th><th>Rodzaj i cena</th><th>Dostawa</th><th>Status</th></tr></thead>
            <tbody>
              {offers.map((o) => (
                <tr key={o.id} className="click" onClick={() => go(`${base}/potrzeby/${o.need_id}`)}>
                  <td><b>{o.need_name}</b></td>
                  <td>{o.firm_name}<br />{o.firm_verified ? <Badge type="wer" /> : null}</td>
                  <td>{o.accepted_qty || o.qty} {o.unit}</td>
                  <td><Badge type={o.kind} /> {o.kind === "dar" ? "za darmo" : zl(o.final_price || o.unit_price)}{o.price_alert ? <><br /><PriceAlert pct={o.price_vs_ref_pct} /></> : null}</td>
                  <td>{o.with_delivery ? o.slot_label || "—" : "bez dostawy"}</td>
                  <td><Badge color={STATUS[o.status][1]}>{STATUS[o.status][0]}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

// ---------------------------------------------------------------- G7 Transport
function Transport() {
  const [orders, reload] = usePoll(() => api("/transport"));
  const act = useAction();
  const cols = [["szukamy", "Szukamy przewoźnika", "orange"], ["przypisane", "Przyjęte / w drodze", "navy"], ["dostarczone", "Dostarczone", "green"]];
  return (
    <>
      <div><h1>Transport</h1><p className="muted">Zlecenia powstają same, gdy gmina przyjmie ofertę „bez dostawy”</p></div>
      <div className="grid g3" style={{ alignItems: "start" }}>
        {cols.map(([st, label, color]) => (
          <div key={st} className="col">
            <div className="row"><Badge color={color}>{label}</Badge><small>{(orders || []).filter((o) => o.status === st).length}</small></div>
            {(orders || []).filter((o) => o.status === st).map((t) => (
              <Card key={t.id}>
                <div className="row between"><b>{t.offer.accepted_qty} × {t.offer.need_name}</b><Badge type="transport" /></div>
                <small>{t.from} → {t.to}<br />{t.ref_no} · okienko {t.offer.slot_label || "—"}</small>
                {st === "szukamy" && (t.bids.length === 0 ? <div className="note">Brak ofert przewoźników – powiadomiono SMS-em.</div> : (
                  <div className="col" style={{ gap: 6 }}>
                    <small><b>Oferty przewoźników ({t.bids.length})</b></small>
                    {t.bids.map((b) => (
                      <div key={b.id} className="row between">
                        <span>{b.carrier_name} · <b>{b.price === 0 ? "za darmo" : zl(b.price)}</b></span>
                        <Button small onClick={async () => (await act(() => post(`/transport/bids/${b.id}/choose`), "Przewoźnik wybrany")) && reload()}>Wybierz</Button>
                      </div>
                    ))}
                  </div>
                ))}
                {st !== "szukamy" && <small>Przewoźnik: <b>{t.carrier_name}</b> · {t.price === 0 ? "za darmo" : zl(t.price)}</small>}
              </Card>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- G5 Dokumenty („Tarcza Prawna”)
function Documents({ id, base }) {
  const [needs] = usePoll(() => api("/needs"), [], 10000);
  const [doc] = usePoll(() => (id ? api(`/needs/${id}/protocol`) : Promise.resolve(null)), [id], 5000);
  return (
    <>
      <div className="row between noprint">
        <div><h1>Dokumenty</h1><p className="muted">Protokoły generowane z dziennika zdarzeń – dla skarbnika, RIO i NIK</p></div>
        {doc && <Button onClick={() => window.print()}>Drukuj / zapisz PDF</Button>}
      </div>
      <div className="row" style={{ alignItems: "flex-start", gap: 20 }}>
        <Card className="noprint" style={{ width: 280, padding: 10, gap: 4 }}>
          {(needs || []).map((n) => (
            <a key={n.id} href={`${base}/dokumenty/${n.id}`} style={{ padding: "10px 12px", borderRadius: 8, textDecoration: "none", background: String(n.id) === String(id) ? "var(--navy-soft)" : "", color: "var(--text)" }}>
              <b>{n.name}</b><br /><small>{n.covered_dary + n.covered_zakupy} / {n.qty} {n.unit}</small>
            </a>
          ))}
        </Card>
        <div className="grow">
          {!doc ? <Empty>Wybierz potrzebę, aby wygenerować protokół.</Empty> : (
            <div className="doc">
              <h2>{doc.title}</h2>
              <p style={{ textAlign: "center" }} className="muted">{doc.gmina} · {new Date(doc.generated_at * 1000).toLocaleString("pl-PL")} · nr {doc.number}</p>
              <h4>1. Przedmiot i uzasadnienie pilności</h4><p>{doc.subject}</p>
              <h4>2. Podstawa</h4><p>{doc.basis}</p>
              <h4>3. Otrzymane oferty</h4>
              <table>
                <thead><tr><th>Firma</th><th>Ilość</th><th>Cena / jedn.</th><th>Dostawa</th><th>Status</th></tr></thead>
                <tbody>
                  {doc.offers.map((o) => (
                    <tr key={o.id}>
                      <td>{o.firm_name}</td>
                      <td>{o.accepted_qty || o.qty}</td>
                      <td>{o.kind === "dar" ? "dar" : `${zl(o.final_price || o.unit_price)}${o.final_price && o.final_price !== o.unit_price ? ` (z ${zl(o.unit_price)})` : ""}${o.price_alert ? ` (+${o.price_vs_ref_pct}%)` : ""}`}</td>
                      <td>{o.with_delivery ? o.slot_label || "—" : "transport zlecony"}</td>
                      <td>{STATUS[o.status][0]}{o.reject_reason ? ` – ${o.reject_reason}` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h4>4. Uzasadnienie wyboru</h4>{doc.reasons.map((r, i) => <p key={i}>{r}</p>)}
              <h4>5. Weryfikacja dostawców</h4><p>{doc.verification}: aktywne w KRS/CEIDG, czynni podatnicy VAT, rachunki na białej liście.</p>
              <h4>6. Ślad decyzji (zapis niezmienialny)</h4>
              {doc.events.map((e) => <p key={e.id}><small>{hhmm(e.ts)}</small> · {e.user_name || "system / firma"} – {e.details}</p>)}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- G6 Zrealizowane
function Stats() {
  const [s] = usePoll(() => api("/stats"), [], 5000);
  if (!s) return <Empty>Ładowanie…</Empty>;
  const max = Math.max(1, ...s.categories.map((c) => c.dary + c.zakupy));
  return (
    <>
      <div><h1>Zrealizowane</h1><p className="muted">Ogólny wgląd: co dotarło, ile darów, ile wydano</p></div>
      <div className="grid g4">
        <Stat value={s.delivered} label="dostaw odebranych" />
        <Stat value={`${s.gifts_count} · ${s.paid_count}`} label="darów · zakupów" color="navy" />
        <Stat value={zl(s.gifts_value)} label="wartość darów (wg cen sprzed kryzysu)" color="green" />
        <Stat value={zl(s.paid_value)} label="wydano na zakupy" color="orange" />
      </div>
      <div className="grid g2" style={{ alignItems: "start" }}>
        <Card>
          <h3>Kategorie</h3>
          {s.categories.map((c) => (
            <div key={c.category} className="col" style={{ gap: 4 }}>
              <div className="row between"><span>{c.category}</span><small>dary {zl(c.dary)} · zakupy {zl(c.zakupy)}</small></div>
              <Progress dary={c.dary} zakupy={c.zakupy} total={max} />
            </div>
          ))}
        </Card>
        <Card className="tablecard">
          <table>
            <thead><tr><th>Ostatnie dostawy</th><th>Firma</th><th>Ilość</th><th>Godz.</th></tr></thead>
            <tbody>
              {s.recent.map((o) => (
                <tr key={o.id}><td>{o.need_name}</td><td>{o.firm_name} <Badge type={o.kind} /></td><td>{o.received_qty}</td><td>{hhmm(o.received_at)}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- G9 Dostawcy
function Suppliers() {
  const [firms] = usePoll(() => api("/firms"), [], 10000);
  return (
    <>
      <div><h1>Dostawcy</h1><p className="muted">Firmy i przewoźnicy w okolicy</p></div>
      <Card className="tablecard">
        <table>
          <thead><tr><th>Firma</th><th>Kategorie</th><th>Odległość</th><th>Weryfikacja</th><th>Gotowość (umowa ramowa)</th><th>Dostawy</th></tr></thead>
          <tbody>
            {(firms || []).map((f) => (
              <tr key={f.id}>
                <td><b>{f.name}</b><br /><small>NIP {f.nip}</small></td>
                <td><small>{f.categories}</small></td>
                <td>{f.distance_km} km</td>
                <td>{f.verified ? <Badge type="wer" /> : <Badge color="yellow">w trakcie weryfikacji</Badge>}</td>
                <td>{f.readiness ? <span style={{ color: "var(--navy)", fontWeight: 600 }}>{f.readiness}</span> : <small>—</small>}</td>
                <td><b>{f.deliveries}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- G10 Skarbnik
function Treasurer() {
  const [data, reload] = usePoll(() => api("/treasurer"));
  const [comment, setComment] = useState({});
  const act = useAction();
  if (!data) return <Empty>Ładowanie…</Empty>;
  return (
    <>
      <div className="row between">
        <div><h1>Do akceptacji skarbnika</h1><p className="muted">Kontrasygnata zobowiązań (art. 46 ust. 3 ustawy o samorządzie gminnym) · limit bez akceptacji: {zl(data.approval_limit)}</p></div>
        <Badge color="orange">{data.items.length} czeka</Badge>
      </div>
      {data.items.length === 0 && <Empty>Nic nie czeka na akceptację. Dary nie wymagają kontrasygnaty.</Empty>}
      {data.items.map((o) => (
        <Card key={o.id} className="hl">
          <div className="row between">
            <div>
              <h2>{o.firm_name} · {o.accepted_qty} × {o.need_name} · {zl(o.accepted_qty * o.final_price)} netto</h2>
              <small>Przyjęte przez: {o.accepted_by_name || "—"}, {hhmm(o.accepted_at)}{o.final_price !== o.unit_price ? ` · po negocjacji (${zl(o.unit_price)} → ${zl(o.final_price)}/szt.)` : ""} · {o.ref_no}</small>
            </div>
            <Badge color="yellow">dostawa {o.slot_label || "—"}</Badge>
          </div>
          <div className="grid g5">
            {o.checks.map((c) => (
              <div key={c.label} className={`note ${c.ok ? "green" : "red"}`} style={{ color: "var(--text)" }}>
                <b style={{ color: c.ok ? "var(--green)" : "var(--red)" }}>{c.ok ? "✓" : "!"} {c.label}</b><br />{c.text}
              </div>
            ))}
          </div>
          <div className="note" style={{ background: "var(--bg)" }}><small>Klasyfikacja budżetowa</small><br />{o.classification}</div>
          <div className="row">
            <input placeholder="Komentarz (wymagany przy odrzuceniu)" value={comment[o.id] || ""} onChange={(e) => setComment({ ...comment, [o.id]: e.target.value })} />
            <Button kind="sec" onClick={async () => (await act(() => post(`/offers/${o.id}/deny`, { comment: comment[o.id] }), "Odrzucono")) && reload()}>Odrzuć</Button>
            <Button kind="ok" onClick={async () => (await act(() => post(`/offers/${o.id}/approve`), "Zaakceptowano – firma dostała potwierdzenie")) && reload()}>Akceptuję (kontrasygnata)</Button>
          </div>
        </Card>
      ))}
      <div className="note navy">W kryzysie gmina może ustawić limit „zgody z góry” – poniżej niego płatne oferty przechodzą od razu, a skarbnik widzi je w historii.</div>
    </>
  );
}
