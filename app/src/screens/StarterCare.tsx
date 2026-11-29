import { useState } from 'preact/hooks';
import { starterPlan, type Step } from '../../../core/src/index';
import { dayName, hhmm } from '../format';
import { addPlan, daysSinceFed, logStarter, useStore, type StarterLogEntry, type StarterLogKind } from '../store';

const HOUR = 3_600_000;
type T = 'stiff' | 'liquid';
/** no exact clock times: start now, start tomorrow morning, or be ready around tomorrow morning */
type When = 'now' | 'tomorrow' | 'readyTomorrow';
const morning = (h: number, now: number): number => { const d = new Date(now); d.setDate(d.getDate() + 1); d.setHours(h, 0, 0, 0); return d.getTime(); };
const H: Record<T, number> = { stiff: 0.5, liquid: 1 };

function Seg({ value, set, label }: { value: T; set: (t: T) => void; label: string }) {
  return (
    <div class="seg" role="group" aria-label={label}>
      <button class={value === 'stiff' ? 'on' : ''} aria-pressed={value === 'stiff'} onClick={() => set('stiff')}>קשה (50%)</button>
      <button class={value === 'liquid' ? 'on' : ''} aria-pressed={value === 'liquid'} onClick={() => set('liquid')}>נוזלי (100%)</button>
    </div>
  );
}

const KIND_TEXT: Record<StarterLogKind, string> = { fed: 'האכלתי', discard: 'זרקתי', used: 'השתמשתי בבצק', split: 'הפרדתי חלק', convert: 'המרתי סוג', fridge: 'הכנסתי למקרר', out: 'הוצאתי מהמקרר' };

export const logText = (e: StarterLogEntry): string => {
  const g = e.grams !== undefined ? ` ${Math.round(e.grams)} ג'` : '';
  const t = e.type ? ` ל${e.type === 'stiff' ? 'קשה' : 'נוזלי'}` : '';
  return `${KIND_TEXT[e.kind]}${e.kind === 'fed' ? ` (יש עכשיו${g})` : g}${e.kind === 'split' ? ` להפוך ל${e.type === 'stiff' ? 'קשה' : 'נוזלי'}` : t}`;
};

/** what I did with the starter, on its own: remembers when, how much, and what was thrown away */
function StarterLog({ onSplit }: { onSplit: (grams: number, to: T) => void }) {
  const { starter } = useStore();
  const [kind, setKind] = useState<StarterLogKind>('fed');
  const [n, setN] = useState('');
  const [type, setType] = useState<T>(starter.type === 'stiff' ? 'liquid' : 'stiff');
  const needsGrams = kind === 'fed' || kind === 'discard' || kind === 'used' || kind === 'split';
  const g = parseFloat(n);
  const ok = !needsGrams || (Number.isFinite(g) && g >= 0);
  const log = starter.log ?? [];
  const other: T = starter.type === 'stiff' ? 'liquid' : 'stiff';
  const save = () => {
    logStarter(kind, needsGrams ? g : undefined, kind === 'convert' ? type : kind === 'split' ? other : undefined);
    if (kind === 'split') onSplit(g, other);
    setN('');
  };
  return (
    <section class="card" aria-label="יומן הסטארטר" data-testid="starter-log">
      <strong>מה עשיתי עם הסטארטר</strong>
      <span class="muted" data-testid="starter-now">{starter.known ? `${starter.type === 'stiff' ? 'קשה' : 'נוזלי'}, ${starter.grams !== undefined ? `בערך ${Math.round(starter.grams)} ג'` : 'כמות לא ידועה'}, ${starter.inFridge ? 'במקרר' : 'בחוץ'}` : 'עוד לא הגדרת סטארטר'}</span>
      <div class="chips" role="group" aria-label="מה עשיתי">
        {(Object.keys(KIND_TEXT) as StarterLogKind[]).map((k) => (
          <button class={`chip ${kind === k ? 'on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND_TEXT[k]}</button>
        ))}
      </div>
      {needsGrams && <label class="field">{kind === 'fed' ? 'כמה יש עכשיו (גרם)' : kind === 'discard' ? 'כמה זרקתי (גרם)' : kind === 'split' ? `כמה להפריד להפיכה ל${other === 'stiff' ? 'קשה' : 'נוזלי'} (גרם)` : 'כמה לקחתי (גרם)'}<input type="number" inputMode="numeric" min="0" aria-label="כמות בגרם" value={n} onInput={(e) => setN(e.currentTarget.value)} /></label>}
      {kind === 'convert' && <Seg value={type} set={setType} label="לאיזה סוג" />}
      {kind === 'split' && <span class="muted">הסטארטר שלך נשאר כמו שהוא, והחלק שהפרדת עובר לתוכנית למטה.</span>}
      <button class="btn primary small" disabled={!ok} onClick={save}>{kind === 'split' ? 'הפרד ותכנן' : 'שמור ביומן'}</button>
      {log.length > 0 && (
        <ul style="padding-inline-start:18px;margin:0;display:flex;flex-direction:column;gap:4px">
          {log.slice(0, 5).map((e) => (
            <li data-testid="starter-log-item"><span class="muted">{dayName(e.at)} {hhmm(e.at)}</span> · {logText(e)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** All starter care in one place: grow it, switch stiff <-> liquid, and be ready at a chosen time. Usable without a bake. */
export function StarterCare() {
  const { starter, roomTempC } = useStore();
  const now = Date.now();
  const [have, setHave] = useState(starter.grams ?? 30);
  const [from, setFrom] = useState<T>(starter.type);
  const [to, setTo] = useState<T>('liquid');
  const [target, setTarget] = useState(300);
  const [fridge, setFridge] = useState(starter.inFridge);
  const [days, setDays] = useState(starter.known ? daysSinceFed(starter) : 7);
  const [when, setWhen] = useState<When>('now');
  const [temp, setTemp] = useState(roomTempC);
  const [started, setStarted] = useState(false);

  const valid = have > 0 && target > 0;
  const timing = when === 'tomorrow' ? { startAt: morning(8, now) } : when === 'readyTomorrow' ? { readyAt: morning(9, now) } : { startAt: now };
  const p = valid ? starterPlan({ have, fromType: from, fromHydration: H[from], target, toType: to, toHydration: H[to], ...timing, now, daysInFridge: fridge ? days : undefined, tempC: temp }) : null;

  const start = () => {
    if (!p) return;
    const t0 = Date.now();
    const steps: Step[] = p.steps.map((s, i) => ({ id: `s${i}`, kind: s.kind === 'ready' ? 'custom' : s.kind === 'revive' ? 'revive' : 'feed', title: s.title, at: s.at, alarm: true, note: s.note }));
    addPlan({
      title: `סטארטר ${to === 'stiff' ? 'קשה' : 'נוזלי'} ${target} ג'`,
      createdAt: t0,
      steps,
      amounts: [],
      build: p.steps.filter((s) => s.amounts).map((s) => s.note.split('.')[0]).join(' · '),
    });
    setStarted(true);
  };

  return (
    <main>
      <div>
        <span class="sub">הסטארטר</span>
        <h1>טיפול בסטארטר</h1>
      </div>
      <span class="muted">בלי קשר לאפייה: להגדיל, להפוך קשה לנוזלי (או להפך) ולהגיע לכמות שרוצים בזמן שרוצים. כל שלב הופך לשעון.</span>

      <StarterLog onSplit={(g, to) => { setHave(g); setFrom(to === 'liquid' ? 'stiff' : 'liquid'); setTo(to); setFridge(false); }} />

      <section class="card">
        <strong>מה יש לי</strong>
        <Seg value={from} set={setFrom} label="סוג הסטארטר שיש לי" />
        <label class="field">כמה יש (גרם)<input type="number" inputMode="numeric" min="1" value={have} onInput={(e) => setHave(+e.currentTarget.value)} /></label>
        <div class="seg" role="group" aria-label="איפה הוא">
          <button class={fridge ? 'on' : ''} aria-pressed={fridge} onClick={() => setFridge(true)}>במקרר</button>
          <button class={!fridge ? 'on' : ''} aria-pressed={!fridge} onClick={() => setFridge(false)}>בחוץ, פעיל</button>
        </div>
        {fridge && <label class="field">כמה ימים במקרר<input type="number" inputMode="numeric" min="0" max="365" value={days} onInput={(e) => setDays(+e.currentTarget.value)} /></label>}
      </section>

      <section class="card">
        <strong>מה אני רוצה</strong>
        <Seg value={to} set={setTo} label="סוג הסטארטר שאני רוצה" />
        <div class="grid3">
          <label class="field">כמה (גרם)<input type="number" inputMode="numeric" min="1" value={target} onInput={(e) => setTarget(+e.currentTarget.value)} /></label>
          <label class="field">טמפ' חדר<input type="number" inputMode="numeric" min="10" max="35" value={temp} onInput={(e) => setTemp(+e.currentTarget.value)} /></label>
        </div>
        <strong>מתי?</strong>
        <div class="chips" role="group" aria-label="מתי">
          <button class={`chip ${when === 'now' ? 'on' : ''}`} aria-pressed={when === 'now'} onClick={() => setWhen('now')}>להתחיל עכשיו</button>
          <button class={`chip ${when === 'tomorrow' ? 'on' : ''}`} aria-pressed={when === 'tomorrow'} onClick={() => setWhen('tomorrow')}>להתחיל מחר בבוקר</button>
          <button class={`chip ${when === 'readyTomorrow' ? 'on' : ''}`} aria-pressed={when === 'readyTomorrow'} onClick={() => setWhen('readyTomorrow')}>שיהיה מוכן מחר בערך</button>
        </div>
      </section>

      {p && (
        <section class="card sun" aria-label="התוכנית" data-testid="care-plan">
          <strong>התוכנית</strong>
          {p.problem === 'conversion' && <span role="alert">אי אפשר להגיע להידרציה הזאת בהאכלה אחת מהכמות שיש. כדאי להתחיל מיותר סטארטר.</span>}
          {p.problem === 'tooMuch' && <span role="alert">אין מספיק סטארטר להגיע לכמות הזאת במספר סביר של האכלות. כדאי להקטין את הכמות.</span>}
          {p.late && <span role="alert">לא מספיקים עד מחר. הכי מוקדם: {dayName(p.readyAt)} {hhmm(p.readyAt)}.</span>}
          <ol style="padding-inline-start:20px;margin:0;display:flex;flex-direction:column;gap:8px">
            {p.steps.map((s) => (
              <li data-testid="care-step">
                <span class="num">{dayName(s.at)} {hhmm(s.at)}</span> · <strong>{s.title}</strong>
                <div class="muted">{s.note}</div>
              </li>
            ))}
          </ol>
          {started
            ? <a class="btn primary" href="#/plan">התוכנית רצה, לשעונים ←</a>
            : <button class="btn primary" onClick={start} disabled={!!p.problem}>התחל: שעון לכל שלב</button>}
        </section>
      )}
      <a class="btn small" href="#/starter">עדכון מצב הסטארטר שלי</a>
      <a class="btn small" href="#/calc">מחשבון מהיר: כמה להאכיל?</a>
    </main>
  );
}
