// Przewoźnik, punkt odbioru i publiczna strona gminy (cel kodu QR).
import React, { useState } from "react";
import { api, post } from "../api.js";
import { Badge, Button, Card, Empty, Field, Segmented, hhmm, useAction, usePoll, zl } from "../ui.jsx";
import { NeedsGrid, Topbar } from "./Firma.jsx";

// ---------------------------------------------------------------- P1 Przewoźnik
export function CarrierApp({ user, logout }) {
  const [orders, reload] = usePoll(() => api("/transport"));
  const [sel, setSel] = useState(null);
  const open = (orders || []).filter((o) => o.status === "szukamy");
  const mine = (orders || []).filter((o) => o.carrier_id === user.firm_id);
  const current = (orders || []).find((o) => o.id === sel) || open[0];
  return (
    <div className="portal">
      <Topbar links={[["#/p/zlecenia", "Zlecenia", open.length], ["#/p/zlecenia#kursy", "Moje kursy", mine.length]]} active="#/p/zlecenia" who={user.firm?.name} logout={logout} />
      <main className="main">
        <div className="row" style={{ alignItems: "flex-start", gap: 24 }}>
          <div className="col" style={{ width: 460 }}>
            <h2>Zlecenia transportu w okolicy</h2>
            <small>Powstają same, gdy gmina przyjmie ofertę „bez dostawy”.</small>
            {!orders ? <Empty>Ładowanie…</Empty> : open.length === 0 ? <Empty>Brak otwartych zleceń. Dostaniesz SMS, gdy pojawi się nowe.</Empty> : open.map((t) => (
              <Card key={t.id} className={current?.id === t.id ? "hl" : ""} style={{ cursor: "pointer" }} onClick={() => setSel(t.id)}>
                <div className="row between"><b>{t.offer.accepted_qty} × {t.offer.need_name}</b><Badge type="transport" /></div>
                <small>{t.from} → {t.to}<br />dostawa: {t.offer.slot_label || "do uzgodnienia"} · {t.ref_no}</small>
                {t.my_bid && <Badge color="green">Twoja oferta: {t.my_bid.price === 0 ? "za darmo" : zl(t.my_bid.price)}</Badge>}
              </Card>
            ))}
            <h3 id="kursy">Moje kursy</h3>
            {mine.length === 0 ? <small>Jeszcze brak.</small> : mine.map((t) => (
              <Card key={t.id}>
                <b>{t.offer.accepted_qty} × {t.offer.need_name}</b>
                <small>{t.from} → {t.to} · {t.offer.slot_label}</small>
                <Badge color={t.status === "dostarczone" ? "green" : "navy"}>{t.status === "dostarczone" ? "Dostarczone" : "Przydzielone – jedź"}</Badge>
              </Card>
            ))}
          </div>
          <div className="grow">{current ? <BidForm t={current} onDone={reload} /> : null}</div>
        </div>
      </main>
    </div>
  );
}

function BidForm({ t, onDone }) {
  const [free, setFree] = useState(false);
  const [price, setPrice] = useState(450);
  const act = useAction();
  return (
    <Card>
      <h2>{t.offer.accepted_qty} × {t.offer.need_name}</h2>
      {[["Skąd", t.from], ["Dokąd", `${t.to} · okienko ${t.offer.slot_label || "—"}`], ["Ładunek", `${t.offer.accepted_qty} ${t.offer.unit}`], ["Nr zamówienia", t.ref_no]].map(([k, v]) => (
        <div key={k} className="row"><small style={{ width: 110 }}>{k}</small><b>{v}</b></div>
      ))}
      <h3>Twoja oferta</h3>
      <Segmented value={free} onChange={setFree} options={[[true, "Za darmo"], [false, "Za opłatą"]]} />
      {!free && <Field label="Cena za cały kurs (zł)" hint="gmina widzi też oferty darmowe i wybiera"><input type="number" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>}
      <Button onClick={async () => (await act(() => post(`/transport/${t.id}/bids`, { free, price: Number(price) }), "Oferta transportu wysłana do gminy")) && onDone()}>
        {t.my_bid ? "Zmień ofertę transportu" : "Zgłoś ofertę transportu"}
      </Button>
    </Card>
  );
}

// ---------------------------------------------------------------- O1 Punkt odbioru
export function PointApp({ user, logout }) {
  const [slots, reload] = usePoll(() => api("/point/deliveries"));
  const [issue, setIssue] = useState(null);
  const act = useAction();
  const all = (slots || []).flatMap((s) => s.deliveries);
  const receive = async (o, body = {}) => (await act(() => post(`/offers/${o.id}/receive`, body), "Odebrano – zapisane w dokumentach")) && (setIssue(null), reload());
  return (
    <div className="portal">
      <Topbar links={[["#/o/dostawy", "Dostawy dziś", all.filter((o) => o.status === "przyjeta").length]]} active="#/o/dostawy" who={user.gmina?.point_name} logout={logout} />
      <main className="main">
        <div className="row between">
          <div><h1>Dostawy dziś – {user.gmina?.point_name}</h1><p className="muted">Kliknij „Odebrano”, gdy towar jest na miejscu – to zamyka dostawę i trafia do dokumentów.</p></div>
          <div className="row">
            <Badge color="green">{all.filter((o) => o.status === "odebrana").length} odebrane</Badge>
            <Badge color="navy">{all.filter((o) => o.status === "przyjeta").length} czeka</Badge>
          </div>
        </div>
        {!slots ? <Empty>Ładowanie…</Empty> : slots.map((s) => (
          <div key={s.label} className="row" style={{ alignItems: "flex-start", gap: 16 }}>
            <div style={{ width: 130 }}>
              <h3>{s.label}</h3>
              {s.capacity ? <small style={{ color: s.deliveries.length >= s.capacity ? "var(--orange)" : "" }}>{s.deliveries.length} / {s.capacity} dostaw{s.deliveries.length >= s.capacity ? " · pełne" : ""}</small> : null}
            </div>
            <div className="col grow" style={{ gap: 8 }}>
              {s.deliveries.length === 0 && <small className="muted">brak dostaw</small>}
              {s.deliveries.map((o) => (
                <Card key={o.id} className={o.status === "przyjeta" ? "hl" : ""} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 14 }}>
                  <div>
                    <div className="row"><b>{o.need_name} · {o.accepted_qty} {o.unit}</b><Badge type={o.kind} /></div>
                    <small>{o.firm_name}{o.transport ? ` · przewoźnik: ${o.transport.status === "szukamy" ? "szukamy" : "przydzielony"}` : ""} · nr do SMS: <b>{o.id}</b></small>
                  </div>
                  {o.status === "odebrana" ? (
                    <Badge color="green">✓ Odebrano {hhmm(o.received_at)}{o.received_note ? ` · ${o.received_note}` : ""}</Badge>
                  ) : issue === o.id ? (
                    <IssueForm o={o} onSend={(b) => receive(o, b)} onCancel={() => setIssue(null)} />
                  ) : (
                    <div className="row">
                      <Button kind="sec" small onClick={() => setIssue(o.id)}>Brak / uszkodzone</Button>
                      <Button kind="ok" small onClick={() => receive(o)}>Odebrano</Button>
                    </div>
                  )}
                </Card>
              ))}
            </div>
          </div>
        ))}
        <div className="note">Bez internetu? Wyślij SMS „ODEBRANO {all.find((o) => o.status === "przyjeta")?.id ?? "nr"}” – system potwierdzi dostawę po numerze zamówienia (przycisk 📱 SMS w rogu).</div>
      </main>
    </div>
  );
}

function IssueForm({ o, onSend, onCancel }) {
  const [qty, setQty] = useState(o.accepted_qty);
  const [note, setNote] = useState("2 szt. uszkodzone");
  return (
    <div className="row">
      <input type="number" style={{ width: 80 }} value={qty} onChange={(e) => setQty(e.target.value)} title="Ile faktycznie odebrano" />
      <input style={{ width: 180 }} value={note} onChange={(e) => setNote(e.target.value)} />
      <Button kind="sec" small onClick={onCancel}>Anuluj</Button>
      <Button kind="warn" small onClick={() => onSend({ qty: Number(qty), note })}>Zapisz odbiór</Button>
    </div>
  );
}

// ---------------------------------------------------------------- Publiczna lista potrzeb (cel kodu QR)
export function PublicNeeds({ gminaId, user }) {
  const [data] = usePoll(() => api(`/public/gminy/${gminaId}`), [gminaId], 5000);
  return (
    <div className="portal">
      <Topbar links={[[`#/publiczna/${gminaId}`, "Lista potrzeb (publiczna)"]]} active={`#/publiczna/${gminaId}`} who={user ? user.name : "Gość – bez logowania"} />
      <main className="main">
        {!data ? <Empty>Ładowanie…</Empty> : (
          <NeedsGrid data={data} cta="Dowiozę" onOffer={() => (window.location.hash = user?.role === "firma" ? "#/f/potrzeby" : "#/login")} />
        )}
        <div className="note navy">To strona, na którą prowadzi kod QR z plakatu gminy. Każdy widzi aktualne potrzeby bez instalowania aplikacji. Żeby złożyć ofertę, firma loguje się albo rejestruje (weryfikacja po NIP).</div>
      </main>
    </div>
  );
}
