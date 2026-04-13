import { useState, useEffect, useRef } from "react";
import { toPng } from "html-to-image";

/* ─── Demo Data ─────────────────────────────────────── */
const DEMO_PROFILES = {
  davidehrlich: [
    { title: "Anora", year: "2024", rating: 4, venue: "" },
    { title: "The Brutalist", year: "2024", rating: 4.5, venue: "" },
    { title: "Conclave", year: "2024", rating: 3.5, venue: "" },
    { title: "Dune: Part Two", year: "2024", rating: 4, venue: "" },
    { title: "All We Imagine as Light", year: "2024", rating: 4.5, venue: "" },
    { title: "The Substance", year: "2024", rating: 3, venue: "" },
    { title: "A Real Pain", year: "2024", rating: 3.5, venue: "" },
    { title: "Nosferatu", year: "2024", rating: 3, venue: "" },
    { title: "Challengers", year: "2024", rating: 4, venue: "" },
    { title: "I Saw the TV Glow", year: "2024", rating: 4, venue: "" },
  ],
  demo: [
    { title: "Interstellar", year: "2014", rating: 5, venue: "IMAX" },
    { title: "Parasite", year: "2019", rating: 5, venue: "Alamo Drafthouse" },
    { title: "Everything Everywhere All at Once", year: "2022", rating: 4.5, venue: "AMC" },
    { title: "Past Lives", year: "2023", rating: 4.5, venue: "Angelika" },
    { title: "RRR", year: "2022", rating: 4, venue: "Home" },
    { title: "Oppenheimer", year: "2023", rating: 4.5, venue: "IMAX" },
    { title: "The Holdovers", year: "2023", rating: 4, venue: "Regal" },
    { title: "Poor Things", year: "2023", rating: 4, venue: "A24 Screening" },
  ],
};

const VENUE_GROUPS = {
  CINEMA: [
    "AMC", "Regal", "Cinemark", "Alamo Drafthouse", "IMAX", "Angelika",
    "A24 Screening", "Film Festival", "Drive-In", "Indie Theater",
  ],
  STREAMING: [
    "Netflix", "Prime Video", "Apple TV+", "Max", "Hulu",
    "Disney+", "Peacock", "Criterion Channel", "Mubi", "Tubi",
  ],
  OTHER: ["Home", "Friend's Place", "Airplane"],
};
const ALL_VENUES = [...VENUE_GROUPS.CINEMA, ...VENUE_GROUPS.STREAMING, ...VENUE_GROUPS.OTHER];
const venueCategory = (v) => {
  if (!v) return "";
  if (VENUE_GROUPS.CINEMA.includes(v)) return "CINEMA";
  if (VENUE_GROUPS.STREAMING.includes(v)) return "STREAM";
  if (VENUE_GROUPS.OTHER.includes(v)) return "OTHER";
  return "CUSTOM";
};

/* ─── RSS Parsing ───────────────────────────────────── */
const EMPTY_FEED = Symbol("empty");

const sortByWatched = (arr) => arr
  .filter(m => m.watched)
  .sort((a, b) => (a.watched < b.watched ? 1 : a.watched > b.watched ? -1 : 0));

function parseRSS2JSON(data) {
  if (!data?.items) return [];
  const parsed = data.items.map(item => {
    // rss2json doesn't expose letterboxd:watchedDate, so fall back to pubDate
    // and only keep items that look like diary entries (guid contains "/diary/" or category "diary")
    const guid = item.guid || "";
    const categories = (item.categories || []).join(" ").toLowerCase();
    const isDiary = guid.includes("/diary/") || categories.includes("diary") || !guid.includes("/list/");
    if (!isDiary) return null;

    let t = "", y = "", r = 0;
    const raw = item.title || "";
    const rm = raw.match(/\s-\s([★½]+)$/);
    if (rm) {
      const s = rm[1]; r = (s.match(/★/g)||[]).length + (s.includes("½") ? 0.5 : 0);
      const rest = raw.replace(/\s-\s[★½]+$/, "");
      const p = rest.split(","), lp = p[p.length-1]?.trim();
      if (lp && /^\d{4}$/.test(lp)) { y = lp; t = p.slice(0,-1).join(",").trim(); }
      else t = rest;
    } else {
      const p = raw.split(","), lp = p[p.length-1]?.trim();
      if (lp && /^\d{4}$/.test(lp)) { y = lp; t = p.slice(0,-1).join(",").trim(); }
      else t = raw;
    }
    let watched = "";
    if (item.pubDate) {
      const d = new Date(item.pubDate);
      if (!isNaN(d)) {
        watched = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      }
    }
    return { title: t, year: y, rating: r, venue: "", watched };
  }).filter(m => m && m.title);
  return sortByWatched(parsed);
}

function parseXML(xml) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const channel = doc.querySelector("channel");
  if (!channel) return null;
  const items = doc.querySelectorAll("item");
  const out = [];
  items.forEach(it => {
    const ns = (n) => it.getElementsByTagNameNS("https://letterboxd.com", n)[0]?.textContent;
    const wd = ns("watchedDate");
    // Diary entries always carry letterboxd:watchedDate — skip list/review items that don't
    if (!wd) return;
    const t = ns("filmTitle"), y = ns("filmYear"), r = parseFloat(ns("memberRating") || "0");
    if (t) out.push({ title: t, year: y || "", rating: r, venue: "", watched: wd });
  });
  return sortByWatched(out);
}

async function fetchFeed(user) {
  const url = `https://letterboxd.com/${user}/rss/`;
  let sawValidEmpty = false;

  // XML proxies first — they preserve letterboxd:watchedDate (the true diary date).
  // rss2json is last-resort because it only exposes pubDate (when logged, not watched).
  const proxies = [
    async () => {
      const r = await fetch(`https://corsproxy.io/?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) return null;
      const t = await r.text();
      const m = parseXML(t);
      if (m === null) return null;
      if (m.length) return m;
      sawValidEmpty = true;
      return null;
    },
    async () => {
      const r = await fetch(`https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) return null;
      const t = await r.text();
      const m = parseXML(t);
      if (m === null) return null;
      if (m.length) return m;
      sawValidEmpty = true;
      return null;
    },
    async () => {
      const r = await fetch(`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) return null;
      const t = await r.text();
      const m = parseXML(t);
      if (m === null) return null;
      if (m.length) return m;
      sawValidEmpty = true;
      return null;
    },
    async () => {
      const r = await fetch(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) return null;
      const d = await r.json();
      if (d.status !== "ok") return null;
      const m = parseRSS2JSON(d);
      if (m.length) return m;
      sawValidEmpty = true;
      return null;
    },
  ];

  for (const p of proxies) {
    try { const res = await p(); if (res) return res; } catch (_) {}
  }
  return sawValidEmpty ? EMPTY_FEED : null;
}

/* ─── Components ────────────────────────────────────── */
function Stars({ rating, sz = 12, c = "inherit" }) {
  if (!rating) return <span style={{ fontSize: sz - 2, opacity: 0.25 }}>—</span>;
  return <span style={{ fontSize: sz, letterSpacing: 1, color: c }}>{"★".repeat(Math.floor(rating))}{rating % 1 >= 0.5 ? "½" : ""}</span>;
}

function Perf({ c, n = 24 }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "0 8px" }}>
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} style={{ width: 7, height: 7, borderRadius: "50%", background: c }} />
      ))}
    </div>
  );
}

function TearLine({ c1, c2 }) {
  return (
    <div style={{ display: "flex", alignItems: "center", padding: "0 0", margin: "2px 0" }}>
      <div style={{ width: 16, height: 16, borderRadius: "50%", background: c1, flexShrink: 0, marginLeft: -8 }} />
      <div style={{ flex: 1, borderTop: `1px dashed ${c2}`, margin: "0 6px" }} />
      <div style={{ width: 16, height: 16, borderRadius: "50%", background: c1, flexShrink: 0, marginRight: -8 }} />
    </div>
  );
}

/* ─── The Ticket ────────────────────────────────────── */
function Ticket({ movies, user, theme }) {
  const dk = theme === "dark";
  const c = {
    bg: dk ? "#141118" : "#f2e7cc",
    fg: dk ? "#f5ead0" : "#1a1512",
    sub: dk ? "#7a7265" : "#8a8372",
    gold: dk ? "#f0b955" : "#b07a24",
    red: dk ? "#e05a4a" : "#b83a2c",
    card: dk ? "#1e1a22" : "#eaddbd",
    line: dk ? "#2d2832" : "#d3c7a5",
    hole: dk ? "#0a0910" : "#cdc09d",
    stripe: dk ? "#1f1d20" : "#e7ddc0",
  };
  const serial = `TK-${Date.now().toString(36).toUpperCase().slice(-5)}`;
  const fmtDate = (s) => {
    if (!s) return "";
    const [y, mo, da] = String(s).split("-").map(Number);
    if (!y || !mo || !da) return "";
    const d = new Date(y, mo - 1, da);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" }).toUpperCase();
  };
  const rated = movies.filter(m => m.rating > 0);
  const avg = rated.length ? (rated.reduce((a, m) => a + m.rating, 0) / rated.length).toFixed(1) : "—";
  const best = movies.reduce((b, m) => (m.rating > (b?.rating || 0) ? m : b), movies[0]);
  const d = new Date();

  return (
    <div id="stub-out" style={{
      width: 380, background: c.bg, borderRadius: 14, overflow: "hidden",
      fontFamily: "'Inter', system-ui, sans-serif", color: c.fg, position: "relative",
      boxShadow: dk
        ? "0 4px 12px rgba(0,0,0,0.5), 0 30px 90px rgba(0,0,0,0.6)"
        : "0 4px 12px rgba(0,0,0,0.06), 0 30px 90px rgba(0,0,0,0.1)",
    }}>
      {/* Grain */}
      <div style={{
        position: "absolute", inset: 0, borderRadius: 14, pointerEvents: "none", zIndex: 3, mixBlendMode: "overlay",
        opacity: dk ? 0.08 : 0.05,
        backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='g'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23g)'/%3E%3C/svg%3E")`,
      }} />
      {/* Vignette */}
      <div style={{
        position: "absolute", inset: 0, borderRadius: 14, pointerEvents: "none", zIndex: 2,
        background: dk
          ? "radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,0.35) 100%)"
          : "radial-gradient(ellipse at center, transparent 60%, rgba(0,0,0,0.06) 100%)",
      }} />

      <div style={{ marginTop: -4 }}><Perf c={c.hole} /></div>

      {/* Header */}
      <div style={{ padding: "26px 26px 16px", position: "relative", zIndex: 1 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <div style={{ fontSize: 8, letterSpacing: 5, color: c.sub, marginBottom: 4, fontWeight: 500 }}>PRESENTS</div>
            <div style={{
              fontFamily: "'Bebas Neue', 'Oswald', 'Arial Narrow', sans-serif",
              fontSize: 44, fontWeight: 400, letterSpacing: 3,
              color: c.gold, lineHeight: 0.9,
            }}>TICKETED</div>
            <div style={{ fontSize: 7, letterSpacing: 4, color: c.sub, marginTop: 4, fontWeight: 500 }}>A&nbsp;&nbsp;FILM&nbsp;&nbsp;DIARY</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{
              background: c.red, color: dk ? "#fff" : "#fff",
              fontFamily: "'Bebas Neue', sans-serif",
              padding: "4px 9px 3px", borderRadius: 2,
              fontSize: 11, letterSpacing: 2.5, marginBottom: 6, fontWeight: 400,
            }}>ADMIT ONE</div>
            <div style={{ fontFamily: "'Space Mono', monospace", fontSize: 7.5, color: c.sub, letterSpacing: 1.5, fontVariantNumeric: "tabular-nums" }}>{serial}</div>
            <div style={{ fontFamily: "'Space Mono', monospace", fontSize: 7, color: c.sub, marginTop: 2, letterSpacing: 1 }}>
              {d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }).toUpperCase()}
            </div>
          </div>
        </div>

        <div style={{
          marginTop: 18, padding: "12px 16px", background: c.card, borderRadius: 6,
          display: "flex", justifyContent: "space-between", alignItems: "center",
          border: `1px solid ${c.line}`,
        }}>
          <div>
            <div style={{ fontSize: 7.5, color: c.sub, letterSpacing: 2.5, marginBottom: 4, fontWeight: 600 }}>PATRON</div>
            <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 22, fontWeight: 400, letterSpacing: 1.5, lineHeight: 0.9 }}>@{(user || "cinephile").toUpperCase()}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 7.5, color: c.sub, letterSpacing: 2.5, marginBottom: 4, fontWeight: 600 }}>FEATURES</div>
            <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 22, fontWeight: 400, color: c.gold, letterSpacing: 2, lineHeight: 0.9 }}>{String(movies.length).padStart(2, "0")}</div>
          </div>
        </div>
      </div>

      <TearLine c1={c.hole} c2={c.line} />

      {/* Films */}
      <div style={{ padding: "10px 26px 6px", position: "relative", zIndex: 1 }}>
        <div style={{
          display: "flex", fontSize: 7, color: c.sub, letterSpacing: 3, fontWeight: 600,
          textTransform: "uppercase", paddingBottom: 9, borderBottom: `1px solid ${c.line}`,
        }}>
          <span style={{ width: 26 }}>No.</span>
          <span style={{ flex: 1 }}>Feature</span>
          <span>Stars</span>
        </div>

        {movies.map((m, i) => (
          <div key={i} style={{
            display: "flex", alignItems: "center", padding: "11px 0",
            borderBottom: i < movies.length - 1 ? `1px solid ${c.line}33` : "none",
          }}>
            <div style={{
              width: 26, fontFamily: "'Bebas Neue', sans-serif",
              fontSize: 15, color: c.gold, letterSpacing: 1, flexShrink: 0,
            }}>
              {String(i + 1).padStart(2, "0")}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{
                fontSize: 14, fontWeight: 600, lineHeight: 1.2, letterSpacing: -0.1,
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                maxWidth: 220,
              }}>
                {m.title}
                {m.year && <span style={{ fontWeight: 400, fontSize: 10, color: c.sub, marginLeft: 6, letterSpacing: 0 }}>'{m.year.slice(-2)}</span>}
              </div>
              {(m.venue || m.watched) && (
                <div style={{ fontSize: 9, color: c.sub, marginTop: 3, letterSpacing: 0.3, fontWeight: 500, display: "flex", gap: 8 }}>
                  {m.watched && <span style={{ fontFamily: "'Space Mono', monospace", fontVariantNumeric: "tabular-nums" }}>{fmtDate(m.watched)}</span>}
                  {m.venue && <span>◦ {m.venue}</span>}
                </div>
              )}
            </div>
            <div style={{ flexShrink: 0, color: c.gold, marginLeft: 8, textAlign: "right" }}>
              <Stars rating={m.rating} sz={12} c={c.gold} />
            </div>
          </div>
        ))}
      </div>

      <TearLine c1={c.hole} c2={c.line} />

      {/* Stats row */}
      <div style={{ padding: "10px 26px 14px", position: "relative", zIndex: 1 }}>
        <div style={{ display: "flex", gap: 8 }}>
          {[
            { k: "AVG", v: avg !== "—" ? avg + "★" : "—" },
            { k: "TOP BILLING", v: best?.title?.length > 14 ? best.title.slice(0, 13) + "…" : (best?.title || "—") },
            { k: "LOGGED", v: String(movies.length) },
          ].map((s, i) => (
            <div key={i} style={{
              flex: i === 1 ? 1.6 : 1, textAlign: "center", padding: "9px 4px",
              background: c.card, borderRadius: 4, border: `1px solid ${c.line}`,
            }}>
              <div style={{ fontSize: 6.5, color: c.sub, letterSpacing: 2.5, marginBottom: 5, lineHeight: 1, fontWeight: 600 }}>{s.k}</div>
              <div style={{
                fontFamily: i === 1 ? "'Inter', sans-serif" : "'Bebas Neue', sans-serif",
                fontSize: i === 1 ? 11 : 16, fontWeight: i === 1 ? 700 : 400,
                lineHeight: 1, letterSpacing: i === 1 ? -0.1 : 1.5,
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                color: i === 1 ? c.fg : c.gold,
              }}>{s.v}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Barcode */}
      <div style={{ padding: "4px 26px 22px", textAlign: "center", position: "relative", zIndex: 1 }}>
        <svg width="270" height="26" viewBox="0 0 270 26" style={{ display: "block", margin: "0 auto 8px" }}>
          {Array.from({ length: 68 }).map((_, i) => {
            const w = [1, 1.5, 2, 2.5, 3][Math.floor(Math.random() * 5)];
            const x = i * 4;
            return <rect key={i} x={x} y={0} width={w} height={26} fill={c.fg} opacity={0.14 + Math.random() * 0.22} rx={0.5} />;
          })}
        </svg>
        <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 10, color: c.sub, letterSpacing: 6 }}>
          TICKETED · A FILM DIARY
        </div>
      </div>

      <div style={{ marginBottom: -4 }}><Perf c={c.hole} /></div>
    </div>
  );
}

/* ─── Main ──────────────────────────────────────────── */
export default function App() {
  const [view, setView] = useState("home");
  const [user, setUser] = useState("");
  const [films, setFilms] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [theme, setTheme] = useState("light");
  const [count, setCount] = useState(5);
  const [mode, setMode] = useState("letterboxd");
  const [manual, setManual] = useState([{ title: "", year: "", rating: 0, venue: "", watched: "" }]);
  const [show, setShow] = useState(false);
  const [exporting, setExporting] = useState(false);
  const stubRef = useRef(null);

  useEffect(() => { requestAnimationFrame(() => setShow(true)); }, []);

  const renderPng = async () => {
    if (!stubRef.current) return null;
    // Give fonts a chance to load before rasterizing
    if (document.fonts?.ready) await document.fonts.ready;
    return await toPng(stubRef.current, {
      pixelRatio: 3,
      cacheBust: true,
      backgroundColor: "transparent",
    });
  };

  const downloadPng = async () => {
    setExporting(true);
    try {
      const dataUrl = await renderPng();
      if (!dataUrl) return;
      const handle = (user.trim().replace(/^@/, "") || "ticket").toLowerCase();
      const a = document.createElement("a");
      a.download = `ticketed-${handle}.png`;
      a.href = dataUrl;
      a.click();
    } catch (e) {
      alert("Couldn't generate PNG: " + e.message);
    } finally { setExporting(false); }
  };

  const sharePng = async () => {
    setExporting(true);
    try {
      const dataUrl = await renderPng();
      if (!dataUrl) return;
      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], "ticketed.png", { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: "Ticketed", text: "My film diary" });
      } else {
        // Fallback: copy to clipboard, else download
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          alert("📋 PNG copied to clipboard — paste it into your story!");
        } catch {
          const a = document.createElement("a");
          a.download = "ticketed.png";
          a.href = dataUrl;
          a.click();
        }
      }
    } catch (e) {
      alert("Couldn't share: " + e.message);
    } finally { setExporting(false); }
  };

  const go = async () => {
    const u = user.trim().replace(/^@/, "").toLowerCase();
    if (!u) return;
    setLoading(true); setErr("");

    if (DEMO_PROFILES[u]) {
      setTimeout(() => {
        setFilms(DEMO_PROFILES[u].slice(0, count));
        setView("tag"); setLoading(false);
      }, 600);
      return;
    }

    try {
      const res = await fetchFeed(u);
      if (res === EMPTY_FEED) {
        setErr(`@${u}'s Letterboxd profile is empty — no films logged to their diary yet. Try a different username or use Manual mode.`);
      } else if (res?.length) {
        setFilms(res.slice(0, count));
        setView("tag");
      } else {
        setErr(`Couldn't reach Letterboxd for "${u}". Check the username, or try "demo" to see how it works.`);
      }
    } catch {
      setErr("Network error. Try \"demo\" for a preview!");
    } finally { setLoading(false); }
  };

  const goManual = () => {
    const v = manual.filter(m => m.title.trim());
    if (!v.length) { setErr("Add at least one film"); return; }
    setFilms(v); setView("preview");
  };

  const reset = () => { setView("home"); setFilms([]); setErr(""); };

  const S = {
    inp: {
      width: "100%", padding: "12px 14px", background: "#16141b", border: "1px solid #2d2832",
      borderRadius: 6, color: "#f5ead0", fontSize: 13, fontFamily: "'Inter', sans-serif",
      fontWeight: 500, outline: "none",
      boxSizing: "border-box", transition: "border-color 0.2s",
    },
    pill: (on) => ({
      flex: 1, padding: "11px 0", borderRadius: 4,
      border: `1px solid ${on ? "#f0b955" : "#2d2832"}`,
      background: on ? "#f0b955" : "transparent",
      color: on ? "#141118" : "#7a7265",
      fontFamily: "'Bebas Neue', sans-serif",
      fontSize: 13, fontWeight: 400, letterSpacing: 2.5,
      cursor: "pointer", transition: "all 0.15s",
    }),
    big: (off) => ({
      width: "100%", padding: "16px", borderRadius: 6, border: "none",
      background: off ? "#222228" : "#f0b955",
      color: off ? "#55555a" : "#141118",
      fontFamily: "'Bebas Neue', sans-serif",
      fontSize: 16, fontWeight: 400, letterSpacing: 3,
      cursor: off ? "not-allowed" : "pointer",
    }),
    back: {
      position: "absolute", top: 20, left: 20,
      background: "transparent", border: "1px solid #2d2832",
      borderRadius: 999, padding: "7px 14px 6px 12px",
      color: "#8a8372",
      fontFamily: "'Bebas Neue', sans-serif",
      fontSize: 12, letterSpacing: 2.5, fontWeight: 400,
      cursor: "pointer",
      display: "flex", alignItems: "center", gap: 6,
      transition: "all 0.15s",
    },
  };

  return (
    <div style={{
      minHeight: "100vh", color: "#f5ead0",
      fontFamily: "'Inter', system-ui, sans-serif",
      background: "radial-gradient(ellipse at top, #1a1422 0%, #0a0810 60%, #07060a 100%)",
      opacity: show ? 1 : 0, transition: "opacity 0.4s",
      position: "relative",
    }}>
      <link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Inter:wght@400;500;600;700;800&family=Space+Mono:wght@400;700&display=swap" rel="stylesheet" />
      <style>{`
        *{box-sizing:border-box}
        body{margin:0;background:#07060a}
        input::placeholder{color:#55503f!important}
        input,select,button,textarea{font-family:'Inter', system-ui, sans-serif}
        input:focus,select:focus{border-color:#f0b955!important;outline:none}
        ::-webkit-scrollbar{width:3px}::-webkit-scrollbar-thumb{background:#2d2832;border-radius:3px}
        @keyframes spin{to{transform:rotate(360deg)}}
        @keyframes up{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:translateY(0)}}
        select{color:#f5ead0;background:#16141b}
        .back-btn:hover{border-color:#f0b955!important;color:#f0b955!important}
      `}</style>

      {/* ══════ HOME ══════ */}
      {view === "home" && (
        <div style={{
          display: "flex", flexDirection: "column", alignItems: "center",
          justifyContent: "center", minHeight: "100vh", padding: 24,
          animation: "up 0.5s ease both",
        }}>
          {/* Brand */}
          <div style={{ textAlign: "center", marginBottom: 44 }}>
            <div style={{
              display: "inline-block",
              background: "#e05a4a", color: "#fff",
              fontFamily: "'Bebas Neue', sans-serif",
              padding: "5px 12px 4px", borderRadius: 3,
              fontSize: 12, letterSpacing: 3, marginBottom: 18,
            }}>NOW SHOWING</div>
            <div style={{
              fontFamily: "'Bebas Neue', sans-serif",
              fontSize: 92, fontWeight: 400,
              color: "#f0b955", lineHeight: 0.85, letterSpacing: 6,
              textShadow: "0 2px 24px rgba(240,185,85,0.25)",
            }}>TICKETED</div>
            <div style={{
              fontFamily: "'Inter', sans-serif", fontWeight: 500,
              fontSize: 10, letterSpacing: 8, color: "#7a7265", marginTop: 14,
            }}>
              A&nbsp;&nbsp;FILM&nbsp;&nbsp;·&nbsp;&nbsp;DIARY
            </div>
          </div>

          {/* Toggle */}
          <div style={{
            display: "flex", gap: 3, background: "#141118", borderRadius: 8, padding: 3,
            marginBottom: 26, width: "100%", maxWidth: 340,
          }}>
            {["letterboxd", "manual"].map(m => (
              <button key={m} onClick={() => { setMode(m); setErr(""); }} style={S.pill(mode === m)}>
                {m.toUpperCase()}
              </button>
            ))}
          </div>

          <div style={{ width: "100%", maxWidth: 340 }}>
            {mode === "letterboxd" ? (<>
              <label style={{ fontSize: 7.5, letterSpacing: 2.5, color: "#8a8372", display: "block", marginBottom: 7 }}>LETTERBOXD USERNAME</label>
              <input value={user} onChange={e => setUser(e.target.value)}
                onKeyDown={e => e.key === "Enter" && go()} placeholder='try "demo"' style={S.inp} />

              <label style={{ fontSize: 7.5, letterSpacing: 2.5, color: "#8a8372", display: "block", marginTop: 20, marginBottom: 8 }}>FEATURES TO SHOW</label>
              <div style={{ display: "flex", gap: 6 }}>
                {[5, 8, 10].map(n => <button key={n} onClick={() => setCount(n)} style={S.pill(count === n)}>{n}</button>)}
              </div>

              <button onClick={go} disabled={loading || !user.trim()} style={{ ...S.big(loading || !user.trim()), marginTop: 26 }}>
                {loading ? (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <span style={{
                      display: "inline-block", width: 12, height: 12,
                      border: "2px solid #333", borderTopColor: "#f0b955",
                      borderRadius: "50%", animation: "spin 0.7s linear infinite",
                    }} />
                    FETCHING…
                  </span>
                ) : "PRINT TICKET →"}
              </button>
            </>) : (<>
              <label style={{ fontSize: 7.5, letterSpacing: 2.5, color: "#8a8372", display: "block", marginBottom: 7 }}>YOUR NAME</label>
              <input value={user} onChange={e => setUser(e.target.value)} placeholder="@handle" style={{ ...S.inp, marginBottom: 18 }} />
              <div style={{ maxHeight: 300, overflowY: "auto", paddingRight: 4 }}>
                {manual.map((m, i) => (
                  <div key={i} style={{ background: "transparent", border: "1px solid #2d2832", borderRadius: 8, padding: 12, marginBottom: 8 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                      <span style={{ fontSize: 7.5, color: "#8a8372", letterSpacing: 2 }}>FEATURE {String(i + 1).padStart(2, "0")}</span>
                      {manual.length > 1 && <button onClick={() => setManual(p => p.filter((_, j) => j !== i))} style={{ background: "none", border: "none", color: "#443030", cursor: "pointer", fontSize: 16, padding: 0 }}>×</button>}
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input placeholder="Title" value={m.title} onChange={e => setManual(p => p.map((x, j) => j === i ? { ...x, title: e.target.value } : x))} style={{ ...S.inp, flex: 2, padding: "9px 10px", fontSize: 11 }} />
                      <input placeholder="Year" value={m.year} onChange={e => setManual(p => p.map((x, j) => j === i ? { ...x, year: e.target.value } : x))} style={{ ...S.inp, flex: 0.6, padding: "9px 10px", fontSize: 11 }} />
                    </div>
                    <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                      <select value={m.rating} onChange={e => setManual(p => p.map((x, j) => j === i ? { ...x, rating: parseFloat(e.target.value) } : x))} style={{ ...S.inp, flex: 1, padding: "9px 10px", fontSize: 11 }}>
                        <option value={0}>Rating</option>
                        {[0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].map(r => <option key={r} value={r}>{"★".repeat(Math.floor(r))}{r % 1 ? "½" : ""}</option>)}
                      </select>
                      <select value={m.venue} onChange={e => setManual(p => p.map((x, j) => j === i ? { ...x, venue: e.target.value } : x))} style={{ ...S.inp, flex: 1, padding: "9px 10px", fontSize: 11 }}>
                        <option value="">Venue</option>
                        <optgroup label="Cinema">
                          {VENUE_GROUPS.CINEMA.map(v => <option key={v} value={v}>{v}</option>)}
                        </optgroup>
                        <optgroup label="Streaming">
                          {VENUE_GROUPS.STREAMING.map(v => <option key={v} value={v}>{v}</option>)}
                        </optgroup>
                        <optgroup label="Other">
                          {VENUE_GROUPS.OTHER.map(v => <option key={v} value={v}>{v}</option>)}
                        </optgroup>
                      </select>
                    </div>
                  </div>
                ))}
              </div>
              {manual.length < 10 && (
                <button onClick={() => setManual(p => [...p, { title: "", year: "", rating: 0, venue: "", watched: "" }])} style={{
                  width: "100%", padding: 10, background: "transparent", border: "1px dashed #2d2832",
                  borderRadius: 8, color: "#55503f", fontSize: 9, letterSpacing: 2,
                  cursor: "pointer", fontFamily: "inherit", marginBottom: 10,
                }}>+ ADD FEATURE</button>
              )}
              <button onClick={goManual} style={S.big(false)}>PRINT TICKET →</button>
            </>)}

            {err && (
              <div style={{
                marginTop: 16, padding: "11px 14px", background: "#1a1215",
                borderRadius: 6, border: "1px solid #352020",
                color: "#c87065", fontSize: 10, lineHeight: 1.6,
              }}>{err}</div>
            )}
          </div>
        </div>
      )}

      {/* ══════ TAG VENUES ══════ */}
      {view === "tag" && (
        <div style={{
          display: "flex", flexDirection: "column", alignItems: "center",
          padding: "60px 24px 40px", minHeight: "100vh", animation: "up 0.4s ease both",
          position: "relative",
        }}>
          <button className="back-btn" onClick={reset} style={S.back}>← HOME</button>

          <div style={{
            fontFamily: "'Bebas Neue', sans-serif",
            fontSize: 40, fontWeight: 400,
            color: "#f0b955", marginBottom: 6, lineHeight: 0.9, letterSpacing: 4,
          }}>TICKETED</div>
          <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 14, color: "#8a8372", letterSpacing: 3, marginBottom: 4 }}>WHERE DID YOU WATCH?</div>
          <div style={{ fontSize: 9, color: "#55503f", letterSpacing: 2, marginBottom: 22, fontWeight: 500 }}>OPTIONAL — SKIP ANY YOU DON'T REMEMBER</div>

          <div style={{ width: "100%", maxWidth: 420 }}>
            {films.map((m, i) => {
              const cat = venueCategory(m.venue);
              const effectiveCat = cat || m._cat || "CINEMA";
              const isCustom = effectiveCat === "CUSTOM";
              const update = (patch) => setFilms(p => p.map((x, j) => j === i ? { ...x, ...patch } : x));
              const setCat = (newCat) => update({ venue: "", _cat: newCat });
              const catList = effectiveCat === "CINEMA" ? VENUE_GROUPS.CINEMA
                : effectiveCat === "STREAM" ? VENUE_GROUPS.STREAMING
                : effectiveCat === "OTHER" ? VENUE_GROUPS.OTHER : [];
              const segs = [
                { k: "CINEMA", lbl: "Cinema" },
                { k: "STREAM", lbl: "Streaming" },
                { k: "OTHER", lbl: "Other" },
              ];
              return (
                <div key={i} style={{
                  padding: "14px 16px", background: "transparent",
                  border: "1px solid #2d2832", borderRadius: 10, marginBottom: 10,
                }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 12 }}>
                    <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 16, color: "#f0b955", width: 24, flexShrink: 0, letterSpacing: 1 }}>
                      {String(i + 1).padStart(2, "0")}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {m.title}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 3 }}>
                        <span style={{ color: "#f0b955" }}><Stars rating={m.rating} sz={10} c="#f0b955" /></span>
                        {m.watched && (() => {
                          const [y, mo, da] = m.watched.split("-").map(Number);
                          const d = new Date(y, mo - 1, da);
                          return (
                            <span style={{ fontFamily: "'Space Mono', monospace", fontSize: 9, color: "#55503f", letterSpacing: 0.5 }}>
                              {d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }).toUpperCase()}
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                  </div>

                  {/* Segmented category selector */}
                  <div style={{
                    display: "flex", background: "#141118", borderRadius: 6,
                    padding: 3, border: "1px solid #2d2832",
                  }}>
                    {segs.map(({ k, lbl }) => {
                      const on = effectiveCat === k || (k === "CINEMA" && isCustom && cat === "");
                      const active = effectiveCat === k && !isCustom;
                      return (
                        <button key={k} onClick={() => setCat(k)} style={{
                          flex: 1, padding: "8px 0", borderRadius: 4, border: "none",
                          background: active ? "#f0b955" : "transparent",
                          color: active ? "#141118" : (on ? "#f5ead0" : "#7a7265"),
                          fontFamily: "'Inter', sans-serif",
                          fontSize: 11, letterSpacing: 1, fontWeight: 600,
                          cursor: "pointer", transition: "all 0.15s",
                        }}>{lbl}</button>
                      );
                    })}
                  </div>

                  {/* Venue picker */}
                  {!isCustom ? (
                    <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                      <select value={m.venue} onChange={e => update({ venue: e.target.value, _cat: effectiveCat })}
                        style={{ ...S.inp, flex: 1, padding: "10px 12px", fontSize: 12 }}>
                        <option value="">Choose {effectiveCat === "CINEMA" ? "a cinema" : effectiveCat === "STREAM" ? "a service" : "a place"}…</option>
                        {catList.map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                      <button onClick={() => setCat("CUSTOM")} style={{
                        padding: "0 14px", background: "transparent",
                        border: "1px solid #2d2832", borderRadius: 6,
                        color: "#8a8372", fontSize: 11, fontWeight: 600,
                        letterSpacing: 0.5, cursor: "pointer",
                        fontFamily: "'Inter', sans-serif", whiteSpace: "nowrap",
                      }}>Type…</button>
                    </div>
                  ) : (
                    <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                      <input autoFocus placeholder="e.g. Prince Charles Cinema" value={m.venue}
                        onChange={e => update({ venue: e.target.value, _cat: "CUSTOM" })}
                        style={{ ...S.inp, flex: 1, padding: "10px 12px", fontSize: 12 }} />
                      <button onClick={() => setCat("CINEMA")} style={{
                        padding: "0 14px", background: "transparent",
                        border: "1px solid #2d2832", borderRadius: 6,
                        color: "#8a8372", fontSize: 11, fontWeight: 600,
                        letterSpacing: 0.5, cursor: "pointer",
                        fontFamily: "'Inter', sans-serif", whiteSpace: "nowrap",
                      }}>List</button>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Theme */}
            <div style={{ display: "flex", gap: 6, marginTop: 22 }}>
              {["light", "dark"].map(t => (
                <button key={t} onClick={() => setTheme(t)} style={S.pill(theme === t)}>{t.toUpperCase()}</button>
              ))}
            </div>

            <button onClick={() => setView("preview")} style={{ ...S.big(false), marginTop: 16 }}>
              PREVIEW →
            </button>
          </div>
        </div>
      )}

      {/* ══════ PREVIEW ══════ */}
      {view === "preview" && (
        <div style={{
          display: "flex", flexDirection: "column", alignItems: "center",
          padding: "60px 24px 40px", minHeight: "100vh", animation: "up 0.4s ease both",
          position: "relative",
        }}>
          <button className="back-btn" onClick={() => setView(films.length && DEMO_PROFILES[user.trim().replace(/^@/, "").toLowerCase()] !== undefined || mode === "letterboxd" ? "tag" : "home")} style={S.back}>
            ← BACK
          </button>

          <div ref={stubRef}>
            <Ticket movies={films} user={user.trim().replace(/^@/, "")} theme={theme} />
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 28, width: "100%", maxWidth: 380 }}>
            <button onClick={() => setView("tag")} style={{ ...S.pill(false), padding: "13px 0" }}>✎ EDIT</button>
            <button disabled={exporting} onClick={downloadPng} style={{ ...S.big(exporting), flex: 2 }}>
              {exporting ? "SAVING…" : "📥 DOWNLOAD PNG"}
            </button>
          </div>
          <button onClick={sharePng} style={{
            marginTop: 10, width: "100%", maxWidth: 380,
            padding: "11px 0", borderRadius: 6, border: "1px solid #2d2832",
            background: "transparent", color: "#f5ead0",
            fontFamily: "'Bebas Neue', sans-serif", fontSize: 13, letterSpacing: 2.5,
            cursor: "pointer",
          }}>
            📸 SHARE TICKET
          </button>

          <button onClick={reset}
            style={{
              background: "none", border: "none", color: "#444",
              fontSize: 8, letterSpacing: 3, cursor: "pointer",
              fontFamily: "inherit", marginTop: 16, padding: 8,
            }}>
            ↻ START OVER
          </button>
        </div>
      )}
    </div>
  );
}
