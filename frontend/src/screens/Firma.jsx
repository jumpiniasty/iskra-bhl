// Portal firmy (dostawca / darczyńca).
import React, { useState } from "react";
import { api, post, put } from "../api.js";
import {
  Badge, Button, Card, Drawer, Empty, Field, Logo, OnlinePill, Progress, STATUS, Segmented, Stat,
  hhmm, minLeft, mmss, useAction, useNow, usePoll, zl,
} from "../ui.jsx";

export function Topbar({ links, active, who, logout }) {
  return (
    <div className="topbar">
      <Logo />
      <nav>
        {links.map(([href, label, count]) => (
          <a key={href} href={href} className={active === href ? "on" : ""}>
            {label} {count ? <span className="badge orange">{count}</span> : null}
          </a>
        ))}
      </nav>
      <OnlinePill />
      <span className="pill muted badge" style={{ background: "var(--bg)", color: "var(--text)" }}>{who}</span>
      {logout && <Button kind="sec" small onClick={logout}>Wyloguj</Button>}
    </div>
  );
}

export function FirmaApp({ user, route, logout }) {
  const [page] = route;
  const [mine, reloadMine] = usePoll(() => api("/my/offers"), [], 3000);
  const counters = (mine || []).filter((o) => o.status === "kontrpropozycja").length;
  const links = [["#/f/potrzeby", "Potrzeby w okolicy"], ["#/f/oferty", "Moje oferty", counters], ["#/f/dokumenty", "Dokumenty"], ["#/f/profil", "Profil firmy"]];
  const active = `#/f/${page || "potrzeby"}`;
  let screen;
  if (page === "oferty") screen = <MyOffers offers={mine} reload={reloadMine} />;
  else if (page === "dokumenty") screen = <FirmDocuments offers={mine} />;
  else if (page === "profil") screen = <Profile firm={user.firm} />;
  else screen = <NeedsForFirm onOffered={reloadMine} />;
  return (
    <div className="portal">
      <Topbar links={links} active={active} who={user.firm?.name} logout={logout} />
      <main className="main">{screen}</main>
    </div>
  );
}

// ---------------------------------------------------------------- D1 Lista potrzeb (+ D2 panel oferty)
export function NeedsGrid({ data, onOffer, cta = "Dowiozę" }) {
  const [cat, setCat] = useState("Wszystkie");
  useNow();
  const cats = ["Wszystkie", ...new Set(data.needs.map((n) => n.category))];
  const g = data.gmina;
  return (
    <>
      <div className="row between">
        <div>
          <div className="row"><h1>{g.name} potrzebuje</h1><Badge type="wer">✓ Zweryfikowana gmina</Badge></div>
          <p className="muted">Punkt odbioru: {g.point_name}, {g.point_address}</p>
        </div>
        <div style={{ textAlign: "right" }}><small>Kontakt do punktu</small><br /><b style={{ color: "var(--navy)" }}>{g.contact_name} · {g.contact_phone}</b></div>
      </div>
      <div className="row between wrap">
        <div className="chips">{cats.map((c) => <button key={c} className={`chip ${cat === c ? "on" : ""}`} onClick={() => setCat(c)}>{c}</button>)}</div>
        {g.dont_bring && <span className="pill red">Nie przywoź: {g.dont_bring}</span>}
      </div>
      <div className="grid g3">
        {data.needs.filter((n) => cat === "Wszystkie" || n.category === cat).map((n) => (
          <Card key={n.id}>
            <div className="row between" style={{ alignItems: "flex-start" }}>
              <div><h3>{n.name}</h3><small>{n.category} · {n.deadline} · min. {n.min_qty} {n.unit}</small></div>
              {n.urgent ? <Badge type="pilne" /> : null}
            </div>
            <Progress dary={n.covered_dary} zakupy={n.covered_zakupy} total={n.qty} />
            <div className="row between">
              <div>
                <b style={{ color: n.remaining ? "var(--orange)" : "var(--green)" }}>{n.remaining ? `brakuje ${n.remaining} ${n.unit}` : "pokryte ✓"}</b><br />
                <small>{n.covered_dary + n.covered_zakupy} / {n.qty} · oferty jeszcze {minLeft(n.seconds_left)}</small>
              </div>
              <Button small disabled={!n.remaining} onClick={() => onOffer(n)}>{cta}</Button>
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}

function NeedsForFirm({ onOffered }) {
  const [data, reload] = usePoll(() => api("/public/gminy/1"));
  const [need, setNeed] = useState(null);
  if (!data) return <Empty>Ładowanie…</Empty>;
  return (
    <>
      <NeedsGrid data={data} onOffer={setNeed} />
      {need && <OfferDrawer need={need} slots={data.slots} onClose={() => setNeed(null)} onDone={() => { setNeed(null); reload(); onOffered(); window.location.hash = "#/f/oferty"; }} />}
    </>
  );
}

function OfferDrawer({ need, slots, onClose, onDone }) {
  const [qty, setQty] = useState(need.remaining);
  const [kind, setKind] = useState("platna");
  const [price, setPrice] = useState(need.max_price || "");
  const [delivery, setDelivery] = useState(true);
  const [slot, setSlot] = useState(slots.find((s) => s.used < s.capacity)?.id);
  const act = useAction();
  const pct = Math.round((Number(qty) / need.remaining) * 100) || 0;
  const over = kind === "platna" && need.max_price && Number(price) > need.max_price;
  const submit = async () => {
    const r = await act(() => post(`/needs/${need.id}/offers`, { qty: Number(qty), kind, unit_price: Number(price), with_delivery: delivery, slot_id: slot }),
      "Oferta wysłana do gminy");
    if (r) onDone();
  };
  return (
    <Drawer title="Złóż ofertę" onClose={onClose}>
      <small>{need.name} · brakuje {need.remaining} {need.unit} · min. {need.min_qty} {need.unit}{need.max_price ? ` · maks. cena gminy ${zl(need.max_price)}/${need.unit}` : ""}</small>
      <Field label="Ile możesz dostarczyć?" hint={`pokrywa ${pct}% braku – oferta częściowa też jest OK`}>
        <input type="number" min="1" max={need.remaining} value={qty} onChange={(e) => setQty(e.target.value)} />
      </Field>
      <Field label="Rodzaj oferty"><Segmented value={kind} onChange={setKind} options={[["dar", "Za darmo (dar)"], ["platna", "Sprzedam"]]} /></Field>
      {kind === "platna" && (
        <Field label={`Cena za ${need.unit} (zł netto)`} hint={over ? `powyżej maks. ceny gminy (${zl(need.max_price)}) – oferta możliwa, ale gmina zobaczy ostrzeżenie` : undefined}>
          <input type="number" value={price} onChange={(e) => setPrice(e.target.value)} style={over ? { borderColor: "var(--orange)" } : {}} />
        </Field>
      )}
      <Field label="Dostawa"><Segmented value={delivery} onChange={setDelivery} options={[[true, "Z dostawą"], [false, "Bez dostawy (odbiór)"]]} /></Field>
      {!delivery && <div className="note navy">Bez dostawy: po przyjęciu oferty system sam utworzy zlecenie dla przewoźników.</div>}
      <Field label="Okienko dostawy do punktu">
        <Segmented value={slot} onChange={setSlot} options={slots.map((s) => [s.id, `${s.label}${s.used >= s.capacity ? " · pełne" : ""}`, s.used >= s.capacity])} />
      </Field>
      <div style={{ flex: 1 }} />
      {kind === "platna" && <div className="note">Razem: <b>{zl(Number(qty) * Number(price))}</b> netto. Gmina może przyjąć część albo raz zaproponować inną cenę.</div>}
      <Button onClick={submit}>Wyślij ofertę</Button>
    </Drawer>
  );
}

// ---------------------------------------------------------------- D3/D4 Moje oferty
function MyOffers({ offers, reload }) {
  const act = useAction();
  useNow();
  if (!offers) return <Empty>Ładowanie…</Empty>;
  const counters = offers.filter((o) => o.status === "kontrpropozycja");
  const accepted = offers.filter((o) => o.status === "przyjeta");
  const respond = async (o, accept) => (await act(() => post(`/offers/${o.id}/respond`, { accept }), accept ? "Przyjęto nową cenę" : "Podtrzymano pierwotną cenę")) && reload();
  return (
    <>
      <h1>Moje oferty</h1>
      {counters.map((o) => (
        <Card key={o.id} className="warn">
          <div className="row between">
            <div><h2>{o.gmina_name} proponuje inną cenę</h2><small>{o.need_name} · {o.qty} {o.unit} · {o.with_delivery ? `z dostawą ${o.slot_label || ""}` : "bez dostawy"}</small></div>
            <Badge color="yellow">⏱ {mmss(o.counter_seconds_left)} na odpowiedź</Badge>
          </div>
          <div className="grid g4">
            <Stat value={zl(o.unit_price)} label="Twoja oferta" />
            <Stat value={zl(o.counter_price)} label="Propozycja gminy" color="navy" />
            <Stat value={zl(o.ref_price)} label="Średnio przed kryzysem" color="green" />
            <Stat value={zl(o.counter_price * o.qty)} label="Razem po zmianie" />
          </div>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <Button kind="sec" onClick={() => respond(o, false)}>Odrzucam</Button>
            <Button kind="ok" onClick={() => respond(o, true)}>Przyjmuję {zl(o.counter_price)}</Button>
          </div>
        </Card>
      ))}
      {accepted.map((o) => (
        <Card key={o.id}>
          <div className="row" style={{ background: "var(--green-soft)", padding: 16, borderRadius: 12 }}>
            <span style={{ width: 44, height: 44, borderRadius: 999, background: "var(--green)", color: "#fff", display: "grid", placeItems: "center", fontSize: 22 }}>✓</span>
            <div><h2 style={{ color: "var(--green)" }}>Oferta przyjęta – {o.accepted_qty} × {o.need_name}{o.kind === "platna" ? ` po ${zl(o.final_price)}` : " (dar)"}</h2><small>{o.gmina_name} · zamówienie {o.ref_no}{o.kind === "platna" ? ` · razem ${zl(o.accepted_qty * o.final_price)}` : ""}</small></div>
          </div>
          <div className="grid g4">
            <div><small>Adres</small><br /><b>{o.point_name}, {o.point_address}</b></div>
            <div><small>Okienko</small><br /><b>{o.slot_label || "—"}</b></div>
            <div><small>Osoba na miejscu</small><br /><b>{o.contact}</b></div>
            <div><small>Transport</small><br /><b>{o.with_delivery ? "Twoja dostawa" : o.transport?.status === "szukamy" ? "szukamy przewoźnika" : "przewoźnik przydzielony"}</b></div>
          </div>
          <div className="row">
            <Button onClick={() => window.open(`https://www.google.com/maps/search/${encodeURIComponent(o.point_address)}`, "_blank")}>Otwórz nawigację</Button>
            <small>SMS z tymi danymi wysłaliśmy też na Twój numer (kanał zapasowy).</small>
          </div>
        </Card>
      ))}
      <h3>Wszystkie oferty</h3>
      {offers.length === 0 ? <Empty>Nie złożyłeś jeszcze żadnej oferty.</Empty> : (
        <Card className="tablecard">
          <table>
            <thead><tr><th>Potrzeba</th><th>Gmina</th><th>Ilość</th><th>Cena</th><th>Status</th></tr></thead>
            <tbody>
              {offers.map((o) => (
                <tr key={o.id}>
                  <td><b>{o.need_name}</b><br /><small>{o.ref_no}</small></td>
                  <td>{o.gmina_name}</td>
                  <td>{o.accepted_qty || o.qty} {o.unit}</td>
                  <td>{o.kind === "dar" ? <span style={{ color: "var(--green)", fontWeight: 600 }}>za darmo</span> : zl(o.final_price || o.unit_price)}</td>
                  <td><Badge color={STATUS[o.status][1]}>{o.status === "u_skarbnika" ? "Przyjęta – czeka na skarbnika" : STATUS[o.status][0]}</Badge>{o.reject_reason ? <><br /><small>{o.reject_reason}</small></> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

// ---------------------------------------------------------------- D6 Dokumenty i historia
function FirmDocuments({ offers }) {
  if (!offers) return <Empty>Ładowanie…</Empty>;
  const done = offers.filter((o) => ["przyjeta", "odebrana"].includes(o.status));
  const sold = done.filter((o) => o.kind === "platna").reduce((s, o) => s + o.accepted_qty * o.final_price, 0);
  const gifts = done.filter((o) => o.kind === "dar").reduce((s, o) => s + o.accepted_qty * (o.ref_price || 0), 0);
  const toInvoice = done.filter((o) => o.kind === "platna" && o.status === "odebrana").length;
  return (
    <>
      <div className="row between"><div><h1>Dokumenty i historia</h1><p className="muted">Wszystko, czego potrzebuje Twoja księgowa</p></div></div>
      <div className="grid g4">
        <Stat value={done.filter((o) => o.status === "odebrana").length} label="dostaw zrealizowanych" />
        <Stat value={zl(sold)} label="sprzedaż do gmin (netto)" color="navy" />
        <Stat value={zl(gifts)} label="wartość darów" color="green" />
        <Stat value={toInvoice} label="faktur do wystawienia" color="orange" />
      </div>
      <Card className="tablecard">
        <table>
          <thead><tr><th>Zamówienie</th><th>Gmina</th><th>Rodzaj</th><th>Kwota</th><th>Dokumenty</th></tr></thead>
          <tbody>
            {done.map((o) => (
              <tr key={o.id}>
                <td><b>{o.ref_no}</b><br /><small>{o.accepted_qty} × {o.need_name}</small></td>
                <td>{o.gmina_name}</td>
                <td><Badge type={o.kind} /></td>
                <td><b>{o.kind === "dar" ? zl(o.accepted_qty * (o.ref_price || 0)) : zl(o.accepted_qty * o.final_price)}</b></td>
                <td><small>{o.kind === "dar" ? "Umowa darowizny · oświadczenie gminy o przyjęciu" : "Zamówienie gminy (kontrasygnata)"}{o.status === "odebrana" ? ` · potwierdzenie odbioru ${hhmm(o.received_at)}` : " · czeka na odbiór"}</small></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="note">Fakturę wystawiasz bezpośrednio gminie (np. przez KSeF) – platforma nie pośredniczy w płatności. Ulgi podatkowe przy darach zależą od przepisów obowiązujących w danym kryzysie.</div>
    </>
  );
}

// ---------------------------------------------------------------- D5 Profil firmy
const ALL_CATS = ["Osuszanie i pompy", "Energia", "Sprzątanie", "Woda i żywność", "Higiena", "Wynajem sprzętu"];
function Profile({ firm }) {
  const [cats, setCats] = useState((firm?.categories || "").split(",").filter(Boolean));
  const [km, setKm] = useState(firm?.distance_km || 60);
  const [readiness, setReadiness] = useState(firm?.readiness || "");
  const act = useAction();
  const toggle = (c) => setCats(cats.includes(c) ? cats.filter((x) => x !== c) : [...cats, c]);
  return (
    <>
      <div><h1>Profil firmy</h1><p className="muted">Raz uzupełniasz – potem gminy same wysyłają Ci potrzeby z Twoich kategorii</p></div>
      <div className="grid g2" style={{ alignItems: "start" }}>
        <Card>
          <div className="row between"><b>NIP {firm?.nip}</b>{firm?.verified ? <Badge type="wer">✓ Zweryfikowano automatycznie</Badge> : <Badge color="yellow">w trakcie weryfikacji</Badge>}</div>
          <p><small>Nazwa (z KRS)</small><br /><b>{firm?.name}</b></p>
          <p><small>Miasto</small><br /><b>{firm?.city}</b></p>
          <p><small>Telefon do SMS</small><br /><b>{firm?.phone}</b></p>
          <h3>Co możesz dostarczyć?</h3>
          <div className="chips">{ALL_CATS.map((c) => <button key={c} className={`chip ${cats.includes(c) ? "on" : ""}`} onClick={() => toggle(c)}>{cats.includes(c) ? "✓ " : ""}{c}</button>)}</div>
          <Field label={`Zasięg dostaw: ${km} km`}><input type="range" min="5" max="150" value={km} onChange={(e) => setKm(e.target.value)} /></Field>
        </Card>
        <Card className="warn">
          <h3>Gotowość kryzysowa (opcjonalnie)</h3>
          <small>Zadeklaruj, co możesz dać szybko. Gmina zapisze to jako umowę ramową, a Ty dostaniesz powiadomienie jako pierwszy.</small>
          <Field label="Deklaracja"><input value={readiness} onChange={(e) => setReadiness(e.target.value)} placeholder="np. Osuszacze 20 szt. w 4 h" /></Field>
          <Button onClick={() => act(() => put("/my/firm", { categories: cats.join(","), distance_km: km, readiness }), "Profil zapisany")}>Zapisz profil</Button>
        </Card>
      </div>
    </>
  );
}
