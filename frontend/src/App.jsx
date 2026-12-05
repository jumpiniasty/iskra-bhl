import React, { useEffect, useState } from "react";
import { api, getToken, post, setToken } from "./api.js";
import { Button, Field, Logo, OnlinePill, ToastProvider, go, hhmm, useAction, usePoll } from "./ui.jsx";
import { GminaApp } from "./screens/Gmina.jsx";
import { FirmaApp } from "./screens/Firma.jsx";
import { CarrierApp, PointApp, PublicNeeds } from "./screens/Inne.jsx";

// Prosty router na hashu: #/g/potrzeby/2 → ["g","potrzeby","2"]
function useRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

const HOME = { gmina: "#/g/potrzeby", skarbnik: "#/s/akceptacja", firma: "#/f/potrzeby", przewoznik: "#/p/zlecenia", punkt: "#/o/dostawy" };

export default function App() {
  return (
    <ToastProvider>
      <Root />
    </ToastProvider>
  );
}

function Root() {
  const route = useRoute();
  const [user, setUser] = useState(undefined);

  useEffect(() => {
    if (!getToken()) return setUser(null);
    api("/me").then(setUser).catch(() => {
      setToken(null);
      setUser(null);
    });
  }, []);

  const logout = () => {
    setToken(null);
    setUser(null);
    go("#/login");
  };

  // strona publiczna (cel kodu QR) – bez logowania
  if (route[0] === "publiczna") return <PublicNeeds gminaId={route[1] || 1} user={user} />;
  if (user === undefined) return null;
  if (!user || route[0] === "login") {
    return (
      <Login
        onLogin={(u) => {
          setUser(u);
          go(HOME[u.role]);
        }}
      />
    );
  }

  const props = { user, route: route.slice(1), logout };
  let screen;
  if (user.role === "gmina" || user.role === "skarbnik") screen = <GminaApp {...props} />;
  else if (user.role === "firma") screen = <FirmaApp {...props} />;
  else if (user.role === "przewoznik") screen = <CarrierApp {...props} />;
  else screen = <PointApp {...props} />;
  return (
    <>
      {screen}
      <PhoneSimulator user={user} />
    </>
  );
}

const DEMO = [
  ["gmina@nysa.pl", "Gmina – referent (Anna Nowak)"],
  ["skarbnik@nysa.pl", "Gmina – skarbnik (Jan Wiśniewski)"],
  ["aquatech@firma.pl", "Firma – AquaTech"],
  ["kowalski@firma.pl", "Firma – Hurtownia Kowalski"],
  ["transbud@przewoz.pl", "Przewoźnik – TransBud"],
  ["punkt@nysa.pl", "Punkt odbioru – SP nr 12"],
];

function Login({ onLogin }) {
  const [email, setEmail] = useState("gmina@nysa.pl");
  const [password, setPassword] = useState("demo123");
  const act = useAction();
  const submit = async (e, mail) => {
    e?.preventDefault();
    const r = await act(() => post("/login", { email: mail || email, password: mail ? "demo123" : password }));
    if (r) {
      setToken(r.token);
      onLogin(r.user);
    }
  };
  return (
    <div className="login">
      <div className="brand">
        <Logo />
        <h2>Gmina mówi, czego potrzebuje. Firmy dowożą – najpierw dary, potem zakupy. Wszystko udokumentowane.</h2>
        {["Lista potrzeb na żywo", "Oferty częściowe i negocjacja", "Transport i dokumenty dla kontroli"].map((t) => (
          <div key={t} className="tick">
            <i>✓</i>
            {t}
          </div>
        ))}
        <a href="#/publiczna/1" style={{ color: "#fff", marginTop: 12 }}>
          Zobacz publiczną listę potrzeb Gminy Nysa (cel kodu QR) →
        </a>
      </div>
      <div className="form">
        <form className="card" style={{ width: 420, padding: 32, gap: 16 }} onSubmit={submit}>
          <h1>Zaloguj się</h1>
          <Field label="E-mail służbowy">
            <input value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Hasło">
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit">Zaloguj</Button>
          <div className="note navy">Konto gminy aktywujemy po weryfikacji (np. ePUAP). Firmy weryfikujemy automatycznie w KRS/CEIDG.</div>
          <div className="col demo-users" style={{ gap: 6 }}>
            <small>Konta demo (hasło: demo123) – kliknij, aby wejść:</small>
            {DEMO.map(([mail, label]) => (
              <Button key={mail} kind="sec" small type="button" onClick={(e) => submit(e, mail)}>
                {label}
              </Button>
            ))}
          </div>
        </form>
      </div>
    </div>
  );
}

// Symulator telefonu: pokazuje wysłane SMS-y i pozwala wysłać SMS do systemu (kanał bez internetu).
function PhoneSimulator({ user }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [msgs, reload] = usePoll(() => (open ? api("/sms/outbox") : Promise.resolve(null)), [open], 3000);
  const act = useAction();
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    const r = await act(() => post("/sms/incoming", { phone: user.phone, text }));
    if (r) {
      setText("");
      reload();
    }
  };
  return (
    <>
      <button className="phone-btn" onClick={() => setOpen(!open)}>
        📱 SMS {open ? "✕" : ""}
      </button>
      {open && (
        <div className="phone">
          <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)" }}>
            <b>Bramka SMS (symulacja)</b>
            <br />
            <small>Twój numer: {user.phone}. Komendy: ODEBRANO 2 · TAK 3 · NIE 3</small>
          </div>
          <div className="msgs">
            {(msgs || [])
              .slice()
              .reverse()
              .map((m) => (
                <div key={m.id} className={`bubble ${m.direction === "in" ? "in" : ""}`}>
                  <small>
                    {m.direction === "in" ? "do systemu od" : "do"} {m.phone} · {hhmm(m.ts)}
                  </small>
                  {m.text}
                </div>
              ))}
          </div>
          <form className="row" style={{ padding: 8 }} onSubmit={send}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="np. ODEBRANO 2" />
            <Button small>Wyślij</Button>
          </form>
        </div>
      )}
    </>
  );
}

export { OnlinePill };
