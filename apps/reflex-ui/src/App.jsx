import { useState } from 'react';
import { GridCursor, ReflexCursor } from './components/ReflexCursor';
import { DownloadButton, DownloadSection, REPO, useReleases, useSystem } from './downloads';

const A = '/assets/';

function GitHubMark() {
  return <svg className="gh-mark" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.56 9.56 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z"/></svg>;
}

function Waveform() {
  return <span className="waveform" aria-hidden="true">{[8,15,22,13,19].map((h,i)=><i key={i} style={{height:h}} />)}</span>;
}

function CommandPill({ children }) {
  return <div className="command-pill"><Waveform /><span>{children}</span></div>;
}

function Traffic() {
  return <span className="traffic" aria-hidden="true"><i /><i /><i /></span>;
}

function WindowBar({ label }) {
  return <div className="window-bar"><Traffic /><span>{label}</span></div>;
}

function NotesWindow() {
  return <article className="app-window notes-window"><WindowBar label="Notes — Today" /><div className="window-content notes-content"><span className="note-tag">New note</span><h3>Today</h3><p>Call Mom at 6 pm</p><span className="text-caret" /></div><CommandPill>Open Notes and type: Call Mom at 6 pm</CommandPill></article>;
}

function MedicalWindow() {
  return <article className="app-window medical-window active-window"><WindowBar label="medicare.plus/doctors" /><div className="window-content"><div className="app-head"><b><span className="medical-icon">♧</span> MediCare+</b><span>Doctors</span><button>Book</button></div><span className="soft-label">TRUSTED CARE</span><h3>Modern healthcare for your family</h3><div className="doctor-card"><span className="avatar">👩🏽‍⚕️</span><span><b>Dr. Sarah Smith</b><small>Available today · 2:00 PM</small></span><button>Book</button></div><div className="success-row">✓ Booked 2:00 PM — after you confirmed</div></div><CommandPill>Book Dr. Sarah Smith for 2 PM</CommandPill></article>;
}

function ApiWindow() {
  return <article className="app-window api-window"><WindowBar label="docs.nimbus.dev/auth" /><div className="window-content api-layout"><aside><b>Nimbus API</b><span>Getting started</span><span>Authentication</span><span>Rate limits</span><span>Webhooks</span></aside><main><h3>Authentication</h3><p>Secure every request with OAuth 2.0 tokens.</p><div className="code-block"><span>Authorization:</span> Bearer {'{token}'}</div><div className="success-row">✓ 100 requests/min · webhooks retried 3×</div></main></div><CommandPill>Read the docs and give me a summary</CommandPill></article>;
}

function DesignWindow() {
  return <article className="app-window design-window"><WindowBar label="studio.design/new" /><div className="window-content design-layout"><aside><b>Templates</b><span>Text</span><span>Photos</span><span>Export</span></aside><main><div className="sale-art"><small>NEW COLLECTION</small><b>Summer<br/>Sale</b><span>up to 50% off</span></div><div className="design-status">✓ Step 1 of 3 — adapting your brand system</div></main></div><CommandPill>Make a summer sale campaign in every size</CommandPill></article>;
}

function MailWindow() {
  return <article className="app-window mail-window"><WindowBar label="Mail — New message" /><div className="window-content mail-content"><p><span>To</span> sam@studio.co</p><p><span>Subject</span> Running late</p><div className="mail-copy">Hi Sam, I’m running about 15 minutes late — see you soon.</div><div className="mail-actions"><button>Send</button><button>Save draft</button></div></div><CommandPill>Reply to Sam — save it as a draft</CommandPill></article>;
}

const tasks = [
  {type:'analytics', app:'Sheets · Revenue', title:'Analyze Q3 sales report', meta:'27 regions · 18,420 rows', status:'Insights ready', command:'Find the growth drivers and risks'},
  {type:'document', app:'Finance · Brief', title:'Prepare financial summary', meta:'Board update · Q3', status:'Draft complete', command:'Turn the workbook into an executive brief'},
  {type:'research', app:'Research workspace', title:'Research competitors', meta:'12 companies · 46 sources', status:'Evidence mapped', command:'Compare positioning, pricing, and traction'},
  {type:'proposal', app:'Docs · Proposal', title:'Draft client proposal', meta:'Aster Labs · Enterprise', status:'Ready for review', command:'Build a tailored proposal from our notes'},
  {type:'calendar', app:'Calendar · Team', title:'Schedule team meeting', meta:'7 calendars · 3 time zones', status:'Best slot found', command:'Find 45 minutes for the launch review'},
  {type:'mail', app:'Mail · Priority', title:'Review and summarize emails', meta:'18 important threads', status:'6 actions extracted', command:'Brief me and draft the urgent replies'},
  {type:'crm', app:'CRM · Pipeline', title:'Update CRM records', meta:'42 leads · enrichment on', status:'Records verified', command:'Sync the event leads and fix duplicates'},
  {type:'dashboard', app:'Analytics · Weekly', title:'Generate weekly analytics', meta:'Product · Growth · Revenue', status:'Report published', command:'Create this week’s operating dashboard'},
  {type:'vendors', app:'Procurement · Compare', title:'Compare vendor pricing', meta:'8 proposals · 34 line items', status:'Best value found', command:'Normalize every quote and flag trade-offs'},
  {type:'slides', app:'Slides · Strategy', title:'Create presentation', meta:'Leadership offsite · 14 slides', status:'Narrative polished', command:'Turn the strategy memo into a deck'},
  {type:'docs', app:'Developer docs', title:'Review documentation', meta:'API v3 · migration guide', status:'Breaking changes found', command:'Summarize what engineering must change'},
  {type:'support', app:'Support · Queue', title:'Process customer requests', meta:'23 open · SLA monitored', status:'15 safely resolved', command:'Resolve routine requests and escalate risk'},
];

function MiniPreview({ type }) {
  if (type === 'analytics' || type === 'dashboard') return <div className="mini-preview chart-ui"><div className="preview-head"><span>{type === 'dashboard' ? 'Weekly operating KPIs' : 'Revenue by region'}</span><b>LIVE</b></div><div className="bars"><i/><i/><i/><i/><i/><i/></div><div className="metric-row"><b>+18.4%</b><span>vs last period · 3 risks flagged</span></div></div>;
  if (type === 'mail' || type === 'support') return <div className="mini-preview mail-ui"><div className="preview-head"><span>{type === 'support' ? 'Priority support queue' : 'Priority inbox'}</span><b>{type === 'support' ? '23 OPEN' : '18 NEW'}</b></div><div className="mail-row"><span>{type === 'support' ? 'Account access request' : 'Launch approval · Aster Labs'}</span><small>{type === 'support' ? 'SLA 42m' : '2m ago'}</small></div><button>{type === 'support' ? 'Resolve safely' : 'Draft reply'}</button></div>;
  if (type === 'calendar') return <div className="mini-preview calendar-ui"><div className="preview-head"><span>Team availability</span><b>7 CALENDARS</b></div><div className="calendar-slot"><span>10:00</span><b>Launch review</b><span>10:45</span></div><small>Best overlap across 3 time zones</small></div>;
  if (type === 'research' || type === 'docs') return <div className="mini-preview research-ui"><div className="source-card"><b>{type === 'docs' ? 'API v3 migration' : 'Competitive landscape'}</b><span>{type === 'docs' ? '12 breaking changes' : '46 verified sources'}</span></div><p><i/><i/><i/></p><small>Evidence linked and checked</small></div>;
  if (type === 'crm' || type === 'vendors') return <div className="mini-preview table-ui"><div className="preview-head"><span>{type === 'vendors' ? 'Vendor comparison' : 'Pipeline records'}</span><b>{type === 'vendors' ? '8 QUOTES' : '42 LEADS'}</b></div><div className="table-row"><span>{type === 'vendors' ? 'Northstar Cloud' : 'Aster Labs'}</span><b>{type === 'vendors' ? '$8.4k' : 'Qualified'}</b></div><div className="table-row"><span>{type === 'vendors' ? 'Atlas Systems' : 'Nimbus AI'}</span><b>{type === 'vendors' ? '$9.1k' : 'Updated'}</b></div></div>;
  if (type === 'slides') return <div className="mini-preview slides-ui"><aside><i/><i/><i/></aside><main><span>LEADERSHIP OFFSITE</span><b>2027 Strategy</b><small>14 slides · narrative checked</small></main></div>;
  return <div className="mini-preview document-ui"><div className="preview-head"><span>Executive summary</span><b>EDITING</b></div><i/><i/><i/><i className="short"/><span>8 sections refined · figures verified</span></div>;
}

const gridAccents = ['#477cff','#35b7ff','#17ad79','#8c63ff','#ef8a4b','#e0569c','#00a1a7','#5a8dee','#cc7a31','#6c6df0','#2a94d6','#c25488'];

function TaskCard({ task, index }) {
  const accent = gridAccents[index];
  return <article className={`professional-card task-${task.type}`} style={{'--card-index': index, '--accent': accent, '--cursor-delay': `${-(index * .57)}s`}}><div className="task-window-bar"><Traffic/><span>{task.app}</span><i>● active</i></div><div className="task-card-body"><div className="task-title-row"><div><small>AI WORKFLOW</small><h3>{task.title}</h3></div><span>{String(index + 1).padStart(2,'0')}</span></div><MiniPreview type={task.type}/><div className="task-result"><b>✓</b><span><strong>{task.status}</strong>{task.meta}</span></div><div className="task-activity"><i/><span>Reflex is working in this app</span></div></div><CommandPill>{task.command}</CommandPill><GridCursor index={index} color={accent}/></article>;
}

function TaskColumn({ items, direction, speed, offset }) {
  return <div className={`task-column ${direction}`} style={{'--speed': speed, '--offset': offset}}><div className="task-track">{[0,1].map(copy=><div className="task-set" key={copy} aria-hidden={copy === 1}>{items.map(({task,index})=><TaskCard key={`${copy}-${index}`} task={task} index={index}/>)}</div>)}</div></div>;
}

function HeroTaskWall() {
  const columns = [tasks.slice(0,4),tasks.slice(4,8),tasks.slice(8,12)].map(group=>group.map(task=>({task,index:tasks.indexOf(task)})));
  return <div className="task-marquee-wall" aria-label="Reflex working across professional applications"><TaskColumn items={columns[0]} direction="moves-down" speed="31s" offset="-110px"/><TaskColumn items={columns[1]} direction="moves-up" speed="36s" offset="-30px"/><TaskColumn items={columns[2]} direction="moves-down" speed="33s" offset="-170px"/></div>;
}

function SuccessModal({ onClose }) {
  return <div className="success-modal-backdrop" role="presentation" onClick={onClose}><section className="success-modal" role="dialog" aria-modal="true" aria-labelledby="success-title" onClick={(event) => event.stopPropagation()}><span className="success-orbit"/><div className="success-check">✓</div><span>MESSAGE SENT</span><h2 id="success-title">Thank you —<br/>we’ll be in touch.</h2><p>Your message reached the Reflex team. Meanwhile, Reflex is free to download and open source on GitHub.</p><button type="button" onClick={onClose}>Back to Reflex <b>→</b></button></section></div>;
}

const work = [
  ['01','See','Understands the visual context, controls, and state of every app on screen.'],
  ['02','Plan','Breaks complex goals into safe, verifiable actions before it touches anything.'],
  ['03','Act','Moves the cursor, types, navigates, uploads, and coordinates across tools.'],
  ['04','Verify','Inspects the result, catches mistakes, and continues until the work is actually done.'],
];

function App() {
  const [ready, setReady] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState('');
  const sys = useSystem();
  const rel = useReleases();
  const handleBooking = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    data.set('access_key', '7f38dae8-b6e5-4571-949b-586e53587c78');
    data.set('subject', 'Reflex — message from the website');
    data.set('from_name', 'Reflex website');
    setSending(true);
    setFormError('');
    try {
      const response = await fetch('https://api.web3forms.com/submit', { method: 'POST', headers: { Accept: 'application/json' }, body: data });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.message || 'Request failed');
      form.reset();
      setSubmitted(true);
    } catch {
      setFormError('Could not send your request. Please try again in a moment.');
    } finally {
      setSending(false);
    }
  };
  return <div className={ready ? 'app is-ready' : 'app'}>
    <ReflexCursor ready={ready} onReady={() => setReady(true)} />
    <div className="brand-nav" aria-label="Reflex home"><span/><div className="brand-copy"><b>REFLEX</b><i>AI WORKER</i></div></div>
    <main>
      <section className="hero-section" id="top"><div className="sky-bg" /><div className="hero-copy"><div className="url-badge"><i /> reflex.waspid.com</div><h1>Your computer,<br/><span>with a second pair of hands.</span></h1><p>Reflex is a local-first AI worker with its own cursor, voice, and memory.<br/>Give it a task. Watch it work.</p><div className="hero-actions"><DownloadButton sys={sys} rel={rel}/><a className="github-button" href={REPO}><GitHubMark/> Star on GitHub</a></div><small>Free &amp; open source · <a href="#download">Other platforms &amp; formats</a> · Works offline</small></div><HeroTaskWall/><img className="land-foreground" src={`${A}land.png`} alt="" /><div className="voice-dock"><Waveform/><input aria-label="Ask Reflex" type="text" placeholder="Ask Reflex to operate any app on your computer"/><button type="button">Think</button><i>●</i><b><Waveform/></b></div></section>

      <section className="section-c-section"><div className="grid-wash" /><div className="section-c-head"><span>01 · THE CURSOR IS THE AGENT</span><h2>A visible intelligence<br/>inside your computer.</h2><p>You can always see where Reflex is, what it is doing, and when a decision belongs to you.</p></div><div className="full-grid-video"><video autoPlay muted loop playsInline src={`${A}section-c.mp4`} /></div><div className="floating-label label-one">reads the interface</div><div className="floating-label label-two">acts with intent</div><div className="floating-label label-three">checks the outcome</div></section>

      <section className="butterfly-story"><video autoPlay muted loop playsInline src={`${A}reflex-demo.mp4`} /><div className="butterfly-overlay"/><div className="butterfly-content"><span>02 · FROM INTENT TO OUTCOME</span><h2>It doesn’t stop<br/>at the first click.</h2><p>Reflex understands the objective, chooses the right tools, and stays with the work until the result holds up.</p><div className="outcome-grid"><article><i>⌘</i><h3>Ship dependable software</h3><p>Trace a bug through the codebase, make the smallest safe change, run checks, and prepare a clear handoff.</p></article><article><i>✦</i><h3>Produce across creative apps</h3><p>Turn one brief into edited, resized, exported assets—kept consistent across every format.</p></article><article><i>⌁</i><h3>Turn research into decisions</h3><p>Read trusted sources, compare the evidence, and deliver a structured recommendation with citations.</p></article><article><i>✓</i><h3>Pause at consequential steps</h3><p>Payments, messages, publishing, and irreversible changes wait for your explicit approval.</p></article><article><i>↻</i><h3>Recover, inspect, continue</h3><p>When an interface changes or an action fails, Reflex observes the result and finds another path.</p></article></div></div><div className="process-command glass-command"><Waveform/><span>Prepare the launch, verify every detail, and ask me before publishing.</span></div></section>

      <section className="video-story section-shell"><div className="section-heading"><div><span>03 · IN ACTION</span><h2>Not an answer.<br/>A finished result.</h2></div><p>Watch Reflex understand a goal, operate the interface, inspect what changed, and keep going without handing the work back to you.</p></div><div className="device-frame"><div className="device-top"><Traffic/><span>reflex / active session</span><i>● working</i></div><video autoPlay muted loop playsInline src={`${A}reflex-hero.mp4`} /></div><div className="proof-row"><span><b>Sees</b> the live interface</span><span><b>Acts</b> across applications</span><span><b>Checks</b> its own output</span></div></section>

      <DownloadSection sys={sys} rel={rel}/>

      <section id="access" className="closing-section"><div className="booking-glow glow-one"/><div className="booking-glow glow-two"/><div className="booking-shell"><div className="booking-copy"><div className="url-badge"><i/> FREE · OPEN SOURCE · MIT</div><h2>Free for everyone.<br/>Open to everyone.</h2><p>Every feature is included. The local AI models are a free download. The code is on GitHub — read it, build it, improve it. Connect any cloud AI API with your own key, or stay fully local.</p><div className="free-actions"><DownloadButton sys={sys} rel={rel}/><a className="github-button" href={REPO}><GitHubMark/> View source</a></div><div className="booking-trust"><span>01 <b>No cost, no account</b></span><span>02 <b>Any AI API, your key</b></span><span>03 <b>Runs offline</b></span></div></div><form className="prebooking-form" onSubmit={handleBooking}><div className="form-kicker"><span>SAY HELLO</span><i>Ideas &amp; questions</i></div><label><span>Your name</span><input name="name" type="text" placeholder="Alex Morgan" autoComplete="name" required/></label><label><span>Work email</span><input name="email" type="email" placeholder="alex@company.com" autoComplete="email" required/></label><label><span>Your computer</span><select name="platform" defaultValue="" required><option value="" disabled>Select your platform</option><option>macOS</option><option>Windows</option><option>Linux</option></select></label><label><span>Message</span><textarea name="message" rows="3" placeholder="An idea, a question, or what you'd like Reflex to do" required/></label><input type="checkbox" name="botcheck" className="hp-field" tabIndex={-1} autoComplete="off" aria-hidden="true"/><button type="submit" disabled={sending}>{sending ? 'Sending…' : <>Send request <span>→</span></>}</button>{formError && <p className="form-error" role="alert">{formError}</p>}<small>We only use your email to reply.</small></form></div><div className="booking-foot"><span>Built by WASPID</span><span>Local-first AI</span><span>Your work stays yours</span></div></section>
    </main>
    <footer className="site-footer"><div className="footer-links"><a href="#download">Download</a><a href={REPO}>GitHub</a><a href="/docs/getting-started">Docs</a><a href="/live">Control center</a><a href="#top">Back to top ↑</a></div><div className="footer-meta"><span>Free &amp; open source · MIT</span><span>© 2026 WASPID</span></div><div className="footer-wordmark" aria-hidden="true">REFLEX</div></footer>
    {submitted && <SuccessModal onClose={() => setSubmitted(false)} />}
  </div>;
}

export default App;
