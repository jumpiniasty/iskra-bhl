// Wspólne komponenty interfejsu – odpowiedniki komponentów z Figmy.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

export const go = (path) => (window.location.hash = path);

// ---------- formatowanie
export const zl = (v) => `${Math.round(v || 0).toLocaleString("pl-PL")} zł`;
export const hhmm = (ts) => (ts ? new Date(ts * 1000).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) : "—");
export const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const minLeft = (s) => (s > 0 ? `${Math.ceil(s / 60)} min` : "zakończone");

export const STATUS = {
  oczekuje: ["Oczekuje na decyzję", "orange"],
  kontrpropozycja: ["Kontrpropozycja – czeka na firmę", "yellow"],
  u_skarbnika: ["U skarbnika", "navy"],
  przyjeta: ["Przyjęta – w drodze", "navy"],
  odebrana: ["Odebrana", "green"],
  odrzucona: ["Odrzucona", "muted"],
};

// ---------- odświeżanie danych co kilka sekund (zamiast websocketów – prościej na hackathon)
export function usePoll(fn, deps = [], ms = 3000) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async () => {
    try {
      setData(await fnRef.current());
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    reload();
    const t = setInterval(reload, ms);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return [data, reload, error];
}

// zegar do liczników czasu
export function useNow(ms = 1000) {
  const [, setT] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setT((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

// ---------- powiadomienia (toast)
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((text, kind = "ok") => {
    const id = Math.random();
    setItems((x) => [...x, { id, text, kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// wywołanie akcji z obsługą błędu i komunikatem
export function useAction() {
  const toast = useToast();
  return useCallback(
    async (fn, okText) => {
      try {
        const r = await fn();
        if (okText) toast(okText, "ok");
        return r;
      } catch (e) {
        toast(e.message, "err");
        return null;
      }
    },
    [toast]
  );
}

// ---------- komponenty
export function Button({ kind = "main", small, children, ...rest }) {
  return (
    <button className={`btn b-${kind} ${small ? "small" : ""}`} {...rest}>
      {children}
    </button>
  );
}

const BADGES = {
  dar: ["Dar", "green"],
  platna: ["Płatna", "navy"],
  transport: ["Transport", "orange"],
  pilne: ["Pilne", "red"],
  wer: ["✓ Zweryfikowano", "green"],
};
export function Badge({ type, children, color }) {
  const [label, c] = BADGES[type] || [children, color || "muted"];
  return <span className={`badge ${c}`}>{children || label}</span>;
}

export function PriceAlert({ pct }) {
  return <span className="badge yellow">Uwaga cena: +{pct}% vs przed kryzysem</span>;
}

// pasek: zielony = dary, granatowy = zakupy, szary = brakuje
export function Progress({ dary = 0, zakupy = 0, total = 1, height = 8 }) {
  const p = (v) => `${Math.min(100, (v / total) * 100)}%`;
  return (
    <div className="progress" style={{ height }}>
      <div style={{ width: p(dary), background: "var(--green)" }} />
      <div style={{ width: p(zakupy), background: "var(--navy)" }} />
    </div>
  );
}

export function Card({ children, className = "", ...rest }) {
  return (
    <div className={`card ${className}`} {...rest}>
      {children}
    </div>
  );
}

export function Modal({ title, onClose, children, width = 460 }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" style={{ width }} onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <h2>{title}</h2>
          <button className="x" onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Drawer({ title, onClose, children }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <h2>{title}</h2>
          <button className="x" onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children, hint }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Segmented({ options, value, onChange }) {
  return (
    <div className="seg">
      {options.map(([v, l, disabled]) => (
        <button key={String(v)} type="button" disabled={disabled} className={value === v ? "on" : ""} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

export function Stat({ value, label, color = "text" }) {
  return (
    <div className={`stat ${color}`}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

export function Logo({ dark }) {
  return (
    <div className={`logo ${dark ? "dark" : ""}`}>
      <span className="mark">CM</span> CrisisMatch
    </div>
  );
}

export function OnlinePill() {
  return <span className="pill green">● Online · SMS w gotowości</span>;
}
