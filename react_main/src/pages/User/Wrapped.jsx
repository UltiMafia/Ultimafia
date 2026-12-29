import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import UiIcon from "components/ui/UiIcon";
import cop from "images/roles/village/cop-vivid.png";
import mafioso from "images/roles/mafia/mafioso-vivid.png";
import doctor from "images/roles/village/doctor-vivid.png";
import "./Wrapped.css";

const number = (n) => n.toLocaleString("en-US");
const ordinal = (n) => String(n).padStart(2, "0");
const date = (iso) => new Date(iso).toLocaleDateString("en-US", {
  month: "short", day: "numeric", timeZone: "UTC",
});


function Ranking({ rows }) {
  if (!rows.length) return <p>No matches in the archive.</p>;
  return <ol>{rows.map(([name, count], i) => (
    <li key={i}><small>0{i + 1}</small><strong>{name}</strong><b>{number(count)}</b></li>
  ))}</ol>;
}

export function Story({ data: d }) {
  const [index, setIndex] = useState(0);
  const [intro, setIntro] = useState(() =>
    typeof window.matchMedia !== "function" || !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  const touch = useRef(null);
  const minutes = Math.round(d.ms / 60000);
  const decided = d.wins + d.losses;
  const peak = Object.entries(d.months).sort((a, b) => b[1] - a[1])[0];
  const month = new Date(peak[0] + "-01").toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  const span = `${date(d.first)} – ${date(d.last)}, ${d.year}`;
  const slides = [
    ["Your year in Mafia", "Wrapped", <>
      <p>{d.name || "Player"}, you took a seat in <b>{number(d.games)}</b> games.</p>
      <div className="umw-lineup" aria-hidden="true">
        <img src={cop} alt="" />
        <img src={mafioso} alt="" />
        <img src={doctor} alt="" />
      </div>
    </>, `Archived public Mafia games · ${span}`],
    ["Time at the table", "One more game?", <>
      <div className="umw-stat">{number(Math.floor(minutes / 60))}h {minutes % 60}m</div>
      <p>You played on <b>{d.days} {d.days === 1 ? "day" : "days"}</b>. Your busiest month was {month}, with {peak[1]} {peak[1] === 1 ? "game" : "games"}.</p>
    </>, "Full match lengths, including time after death. Lobby waits excluded."],
    ["The verdict", "How it ended", <>
      <div className="umw-stat">{decided ? `${(100 * d.wins / decided).toFixed(1)}%` : "—"}</div>
      <p>Win rate · <b>{d.wins} wins</b> / {d.losses} losses</p>
      {decided > 0 && <div className="umw-track"><i style={{ width: `${100 * d.wins / decided}%` }} /></div>}
    </>, `${d.games - decided} games without a recorded winner excluded from win rate.`],
    ["The regulars", "Your seat in the standings", <>
      <div className="umw-stat">#{number(d.rank)}</div>
      <p>By games played, out of <b>{number(d.population)}</b> accounts. {d.rank === 1 ? "Nobody played more than you." : `${number(d.rank - 1)} played more than you.`}</p>
    </>, `Active = at least one of ${number(d.total)} archived public Mafia games. Ties share a rank.`],
    ["The roll call", "You kept saying…", <Ranking rows={d.said} />,
      `Full names of other players in your ${number(d.messages)} public day-chat messages. Repeats count.`],
    ["Heard around town", "Who said your name?", <Ranking rows={d.heard} />,
      "Exact, case-insensitive mentions at your table. No private or anonymous chat. Common words can match names."],
    ["Your ballot", "Who did you vote the most?", <Ranking rows={d.voted || []} />,
      `${number(d.votes || 0)} non-self votes cast. Re-votes count; unvotes and hidden ballots are excluded.`],
    ["The ballot box", "Who voted you the most?", <Ranking rows={d.votedBy || []} />,
      "Votes cast for you by other players in public village ballots. Self-votes excluded."],
    ["Reading the room", "How often did you vote Mafia?", <>
      <div className="umw-stat">{d.votes ? `${(100 * d.mafiaVotes / d.votes).toFixed(1)}%` : "—"}</div>
      <p><b>{number(d.mafiaVotes || 0)} of {number(d.votes || 0)} votes</b> targeted Mafia-aligned players.</p>
      {d.votes > 0 && <div className="umw-track"><i style={{ width: `${100 * d.mafiaVotes / d.votes}%` }} /></div>}
    </>, "Based on starting alignments. Self-votes, unvotes, hidden ballots and anonymous tables excluded."],
    ["Familiar faces", "Back at your table", <Ranking rows={d.tables} />,
      "Games together, on either side. Anonymous tables excluded."],
    ["The casting call", "Your most dealt roles", <Ranking rows={d.roles} />,
      d.setups.length ? `Most played setup: ${d.setups[0][0]} · ${d.setups[0][1]} games` : "Starting roles, before conversions."],
    ["Private · Only you", "The case file", d.moderation ? <>
      <Ranking rows={[["Reports you filed", d.moderation.filed], ["Reports against you", d.moderation.received], ["Violation tickets", d.moderation.violations]]} />
      <p>A report isn’t a ruling.</p>
    </> : <p>Reports and violations are only available when signed in on UltiMafia. The game archive doesn’t contain them.</p>,
    `Site-wide · ${d.year} calendar year · Individual submissions count separately.`],
  ];
  const last = slides.length - 1;
  const [label, title, body, note] = slides[index];
  useEffect(() => {
    if (!intro) return undefined;
    const timer = setTimeout(() => setIntro(false), 1950);
    return () => clearTimeout(timer);
  }, [intro]);
  useEffect(() => {
    function keys(e) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.target.closest?.("input,textarea,[contenteditable]")) return;
      if (intro) {
        if (["ArrowRight", "ArrowLeft", "Enter", "Escape", " "].includes(e.key)) {
          e.preventDefault();
          setIntro(false);
        }
        return;
      }
      if (e.key === "ArrowRight") setIndex((i) => Math.min(last, i + 1));
      if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [last, intro]);
  return (
    <section className={`umw umw-${index % 3}`} aria-label="UltiMafia Wrapped"
      onTouchStart={(e) => { touch.current = e.touches[0]; }}
      onTouchEnd={(e) => {
        if (!touch.current) return;
        const dx = e.changedTouches[0].clientX - touch.current.clientX;
        const dy = e.changedTouches[0].clientY - touch.current.clientY;
        if (Math.abs(dx) > Math.max(50, Math.abs(dy))) setIndex(Math.min(last, Math.max(0, index + (dx < 0 ? 1 : -1))));
      }}>
      <div className="umw-meter" aria-hidden="true">{slides.map((_, i) => <i key={i} className={i <= index ? "lit" : ""} />)}</div>
      <div className="umw-brand"><b>UltiMafia / {d.year}</b><span>{ordinal(index + 1)} — {ordinal(slides.length)}</span></div>
      <div aria-live="polite" className="umw-frame">
        <div key={index} className="umw-scene">
          <small>{label}</small><h2>{title}</h2>{body}
          <div className="umw-note">{note}</div>
        </div>
      </div>
      <div className="umw-controls">
        <button disabled={!index} aria-label="Previous" onClick={() => setIndex(index - 1)}>
          <UiIcon name="angle-left" />
        </button>
        <button className="umw-next" onClick={() => setIndex(index === last ? 0 : index + 1)}>
          {!index ? "Open my recap" : index === last ? "Replay" : "Next"}
          <UiIcon name={index === last ? "refresh" : "angle-right"} size={20} />
        </button>
      </div>
      {intro && (
        <div
          className="umw-intro"
          aria-hidden="true"
          onClick={() => setIntro(false)}
        >
          <div className="umw-curtain umw-curtain-l" />
          <div className="umw-curtain umw-curtain-r" />
          <div className="umw-intro-content">
            <small>UltiMafia presents · {d.year}</small>
            <div className="umw-intro-cast">
              <img className="umw-cast-1" src={cop} alt="" />
              <img className="umw-cast-2" src={mafioso} alt="" />
              <img className="umw-cast-3" src={doctor} alt="" />
            </div>
            <div className="umw-intro-title">
              {"WRAPPED".split("").map((letter, i) => <span key={i} style={{ "--i": i }}>{letter}</span>)}
            </div>
            <div className="umw-intro-foot"><i />Your year in Mafia<i /></div>
          </div>
        </div>
      )}
    </section>
  );
}

export default function Wrapped() {
  const [data, setData] = useState();
  useEffect(() => {
    let active = true;
    axios.get("/api/user/me/wrapped").then((res) => {
      if (active) setData(res.data || null);
    }).catch(() => { if (active) setData(false); });
    return () => { active = false; };
  }, []);
  if (data === undefined) return <p role="status">Opening your recap…</p>;
  if (data === false) return <p role="alert">Couldn’t load Wrapped. Please refresh to retry.</p>;
  if (!data) return <p>No archived Mafia games were found for this account.</p>;
  return <Story data={data} />;
}
