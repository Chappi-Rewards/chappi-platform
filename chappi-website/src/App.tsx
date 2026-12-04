import { asset } from './lib/asset';
import { useState, type ReactNode } from 'react';
import { SettleHero } from './components/SettleHero';
import { Swirl } from './components/Swirl';
import { Sticker } from './components/Sticker';
import { Icon, type IconName } from './components/Icon';
import { LottiePlayer } from './components/LottiePlayer';
import { useReveal } from './lib/useReveal';

function ExploreButton() {
  return (
    <a href="#how" className="btn-primary min-h-[48px] px-6">Explore Chappi</a>
  );
}

function Nav() {
  const [open, setOpen] = useState(false);
  const links = [
    ['How it works', '#how'],
    ['For shoppers', '#shoppers'],
    ['For merchants', '#merchants'],
    ['About', '#about'],
  ];
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-white/90 backdrop-blur">
      <nav className="mx-auto flex h-[72px] max-w-6xl items-center justify-between px-5" aria-label="Main">
        <a href="#top" aria-label="Chappi home">
          <img src={asset("/brand/chappi-logo-blue.png")} alt="Chappi" className="h-8 w-auto" />
        </a>
        <ul className="hidden items-center gap-8 md:flex">
          {links.map(([label, href]) => (
            <li key={href}>
              <a href={href} className="font-bold text-ink/80 transition-colors hover:text-blue">{label}</a>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-3">
          <a href="#get-the-app" className="btn-primary hidden min-h-[44px] px-5 text-[15px] sm:inline-flex">Explore Chappi</a>
          <button
            className="inline-flex h-11 w-11 items-center justify-center rounded-md text-blue md:hidden"
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label="Menu"
            onClick={() => setOpen(!open)}
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </nav>
      {open && (
        <ul id="mobile-menu" className="space-y-1 border-t border-line px-5 py-4 md:hidden">
          {links.map(([label, href]) => (
            <li key={href}>
              <a href={href} onClick={() => setOpen(false)} className="block rounded-md px-3 py-3 font-bold text-ink hover:bg-blue-tint">{label}</a>
            </li>
          ))}
          <li className="pt-2"><a href="#get-the-app" onClick={() => setOpen(false)} className="btn-primary w-full">Explore Chappi</a></li>
        </ul>
      )}
    </header>
  );
}

function Hero() {
  return (
    <section id="top" className="mx-auto grid max-w-6xl items-center gap-10 px-5 pb-16 pt-10 md:grid-cols-[1fr_1.05fr] md:pb-24 md:pt-16">
      <div>
        <h1 className="stack text-[64px] text-blue sm:text-[88px] lg:text-[104px]">
          Shop<span className="text-zobo">&amp;</span>
          <br />
          Earn<span className="text-zobo">&amp;</span>
          <br />
          Belong.
        </h1>
        <p className="mt-6 max-w-md text-[18px] leading-[28px] text-muted">
          Chappi brings everyday shopping, points and the people around you together in one simple app.
        </p>
        <div className="mt-8">
          <ExploreButton />
        </div>
        <p className="mt-6 text-[15px] text-muted">
          Run a shop? <a href="#merchants" className="font-bold text-blue underline decoration-2 underline-offset-4">See what Chappi does for merchants</a>
        </p>
      </div>
      <SettleHero />
    </section>
  );
}

function Step({ n, title, body, children, tone }: { n: string; title: string; body: string; children: ReactNode; tone: string }) {
  const ref = useReveal<HTMLLIElement>();
  return (
    <li ref={ref} className="reveal flex flex-col overflow-hidden rounded-lg border border-line bg-white">
      <div className={`flex h-56 items-center justify-center ${tone}`}>{children}</div>
      <div className="p-6">
        <h3 className="font-display text-[28px] font-extrabold leading-tight tracking-tight text-ink">
          <span className="mr-2 text-blue">{n}</span>
          {title}
        </h3>
        <p className="mt-2 text-[16px] leading-6 text-muted">{body}</p>
      </div>
    </li>
  );
}

function HowItWorks() {
  return (
    <section id="how" className="bg-cream py-20 md:py-28">
      <div className="mx-auto max-w-6xl px-5">
        <h2 className="stack max-w-2xl text-[48px] text-blue md:text-[64px]">Three steps. No new habits.</h2>
        <div className="mt-6">
          <span className="inline-flex items-center gap-3 rounded-pill bg-yellow px-6 py-3 font-display text-[13px] font-bold uppercase tracking-[0.06em] text-blue-deep">
            Shop <span aria-hidden="true">→</span> Earn <span aria-hidden="true">→</span> Enjoy
          </span>
        </div>
        <ol className="mt-10 grid gap-5 md:grid-cols-3">
          <Step n="1." title="Shop at a participating store" body="Shop at an available Chappi merchant and ask for a purchase QR after checkout." tone="bg-blue-tint">
            <div className="flex items-end gap-4">
              <Sticker kind="fresh" size={92} tilt={-6} />
              <Sticker kind="pin" size={84} tilt={9} />
            </div>
          </Step>
          <Step n="2." title="Verify and earn" body="Scan the purchase QR to verify an eligible purchase and see your points in your account." tone="bg-yellow-soft">
            <LottiePlayer src="lottie/chappi-points-earned.json" className="h-48 w-48" label="Illustration showing an example of 50 points earned" />
          </Step>
          <Step n="3." title="Keep track of your points" body="Check in daily, see your balance and follow your points history in one place." tone="bg-blue">
            <div className="flex items-center gap-3">
              <span className="pill rotate-[-6deg] bg-white px-6 py-3 text-[20px] text-blue shadow-sticker">Everyday wins</span>
              <Sticker kind="smile" size={80} tilt={12} />
            </div>
          </Step>
        </ol>
      </div>
    </section>
  );
}

const SHOPPER_POINTS: { icon: IconName; color: string; title: string; body: string }[] = [
  { icon: 'pin', color: 'stroke-blue', title: 'Plan your shopping', body: 'Build shopping lists and see estimates using catalogue prices.' },
  { icon: 'points', color: 'stroke-zobo', title: 'See your points', body: 'Track your balance and points history in one place.' },
  { icon: 'deals', color: 'stroke-ugu', title: 'Make every check-in count', body: 'Earn points with daily check-ins and build your streak.' },
  { icon: 'support', color: 'stroke-blue-deep', title: 'Stay in the know', body: 'Find your Chappi notifications together in the app.' },
];

function Shoppers() {
  const ref = useReveal<HTMLDivElement>();
  return (
    <section id="shoppers" className="py-20 md:py-28">
      <div ref={ref} className="reveal mx-auto grid max-w-6xl gap-12 px-5 md:grid-cols-[1fr_1.1fr] md:items-center">
        <div className="relative">
          <h2 className="stack text-[48px] text-blue md:text-[64px]">
            Your everyday,
            <br />
            <span className="text-ink">with a little extra.</span>
          </h2>
          <p className="mt-5 max-w-md text-[17px] leading-7 text-muted">
            Make everyday shopping in Nigeria more rewarding, from your shopping list to your points balance.
          </p>
          <div className="mt-8 hidden gap-4 md:flex">
            <Sticker kind="heart" size={72} tilt={-10} />
            <Sticker kind="new" size={80} tilt={8} />
            <Sticker kind="deals" size={76} tilt={-14} />
          </div>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2">
          {SHOPPER_POINTS.map((p) => (
            <li key={p.title} className="rounded-lg border border-line bg-white p-6 shadow-card">
              <Icon name={p.icon} className={p.color} size={36} />
              <h3 className="mt-4 text-[20px] font-bold leading-[26px] text-ink">{p.title}</h3>
              <p className="mt-2 text-[15px] leading-6 text-muted">{p.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const MERCHANT_POINTS: { icon: IconName; title: string; body: string }[] = [
  { icon: 'community', title: 'Connect with shoppers', body: 'Bring your business and your customers closer through everyday shopping.' },
  { icon: 'heart', title: 'Reward regulars', body: 'Recognise eligible purchases with points shoppers can track.' },
  { icon: 'deals', title: 'Make purchases count', body: 'Purchase QR codes help shoppers claim points for eligible transactions.' },
  { icon: 'store', title: 'Build lasting connections', body: 'Give customers another reason to value their everyday visits.' },
];

function Merchants() {
  const ref = useReveal<HTMLDivElement>();
  return (
    <section id="merchants" className="relative overflow-hidden bg-blue py-20 text-white md:py-28">
      <Swirl width={1600} height={900} cx={1.02} cy={-0.05} arms={22} twist={0.8} armClass="fill-white/[0.06]" className="pointer-events-none absolute inset-0 h-full w-full" />
      <div ref={ref} className="reveal relative mx-auto grid max-w-6xl gap-12 px-5 md:grid-cols-[1.1fr_1fr] md:items-center">
        <div>
          <h2 className="stack text-[48px] md:text-[64px]">
            Bring your
            <br />
            customers <span className="text-yellow">back.</span>
          </h2>
          <p className="mt-5 max-w-lg text-[17px] leading-7 text-white/90">
            Make everyday purchases more meaningful and give customers more to enjoy about shopping with you.
          </p>
          <ul className="mt-10 grid gap-6 sm:grid-cols-2">
            {MERCHANT_POINTS.map((p) => (
              <li key={p.title}>
                <Icon name={p.icon} className="stroke-yellow" size={32} />
                <h3 className="mt-3 text-[18px] font-bold">{p.title}</h3>
                <p className="mt-1 text-[15px] leading-6 text-white/85">{p.body}</p>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex justify-center">
          <div className="relative flex aspect-square w-[min(380px,85vw)] flex-col items-center justify-center rounded-full bg-blue-deep text-center shadow-[0_0_0_10px_#fff,0_8px_18px_rgba(11,22,64,0.22)]">
            <img src={asset("/brand/chappi-logo-white.png")} alt="" className="mb-5 w-[40%]" />
            <p className="stack text-[36px] leading-none">
              Earn points
              <br />
              <span className="text-yellow">right here.</span>
            </p>
            <p className="mt-4 max-w-[220px] text-[14px] leading-5 text-white/90">Scan a purchase QR to earn points.</p>
            <span className="pill absolute -right-3 top-2 rotate-[14deg] bg-yellow px-5 py-3 text-[18px] text-blue-deep shadow-sticker">We're on Chappi</span>
            <Sticker kind="smile" size={84} tilt={-8} className="absolute -bottom-2 -left-2" />
          </div>
        </div>
      </div>
    </section>
  );
}

const LINES = [
  { name: 'Shopping', body: 'Make the everyday easier with shopping lists and a clear view of your estimated spend.', dot: 'bg-yellow text-blue-deep', tilt: -6 },
  { name: 'Loyalty', body: 'Make eligible purchases and daily check-ins count towards your points balance.', dot: 'bg-blue text-white', tilt: 5 },
  { name: 'Community', body: 'Bring shoppers and merchants together around the places and purchases that matter.', dot: 'bg-zobo text-white', tilt: -9 },
];

function About() {
  const ref = useReveal<HTMLDivElement>();
  return (
    <section id="about" className="py-20 md:py-28">
      <div ref={ref} className="reveal mx-auto max-w-6xl px-5">
        <h2 className="stack max-w-3xl text-[48px] text-blue md:text-[64px]">
          One company,
          <br />
          <span className="text-ink">built around you.</span>
        </h2>
        <p className="mt-5 max-w-2xl text-[17px] leading-7 text-muted">
          Chappi Retail Limited brings shopping, loyalty and community together to make everyday life easier.
        </p>
        <ol className="mt-12 grid gap-5 md:grid-cols-3">
          {LINES.map((l, i) => (
            <li key={l.name} className="rounded-lg border border-line bg-white p-7">
              <div className="flex items-center gap-3">
                <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-display text-[20px] font-extrabold shadow-sticker ${l.dot}`} style={{ transform: `rotate(${l.tilt}deg)` }} aria-hidden="true">
                  {i + 1}
                </span>
                <h3 className="font-display text-[24px] font-extrabold tracking-tight text-ink">{l.name}</h3>
              </div>
              <p className="mt-4 text-[16px] leading-6 text-muted">{l.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Community() {
  const ref = useReveal<HTMLDivElement>();
  return (
    <section className="bg-blue-tint py-20 md:py-28">
      <div ref={ref} className="reveal mx-auto grid max-w-6xl items-center gap-12 px-5 md:grid-cols-2">
        <div className="relative mx-auto h-[300px] w-full max-w-[440px]">
          <span className="pill absolute left-[4%] top-[8%] rotate-[-9deg] bg-blue px-7 py-4 text-[24px] text-white shadow-sticker ring-[5px] ring-yellow">Shoppers</span>
          <span className="pill absolute right-[2%] top-[22%] rotate-[12deg] bg-yellow px-7 py-4 text-[24px] text-blue-deep shadow-sticker">Merchants</span>
          <span className="pill absolute left-[14%] top-[52%] rotate-[-4deg] bg-ugu px-7 py-4 text-[24px] text-ink shadow-sticker">Neighbours</span>
          <span className="pill absolute right-[8%] top-[68%] rotate-[8deg] bg-zobo px-7 py-4 text-[24px] text-white shadow-sticker">Brands</span>
          <Sticker kind="heart" size={70} tilt={-12} className="absolute left-[46%] top-[34%]" />
        </div>
        <div>
          <h2 className="stack text-[48px] text-blue md:text-[64px]">
            Built with
            <br />
            <span className="text-ink">the people who use it.</span>
          </h2>
          <p className="mt-5 max-w-md text-[17px] leading-7 text-muted">
            Great neighbourhoods are built on everyday connections. Chappi brings shoppers and merchants closer, making each visit a little more meaningful.
          </p>
        </div>
      </div>
    </section>
  );
}

function GetTheApp() {
  return (
    <section id="get-the-app" className="relative overflow-hidden bg-yellow">
      <Swirl width={1600} height={700} cx={0.82} cy={0.6} arms={20} twist={1.3} armClass="fill-yellow-soft" className="pointer-events-none absolute inset-0 h-full w-full" />
      <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 py-20 md:grid-cols-[1.2fr_1fr] md:py-24">
        <div>
          <h2 className="stack text-[52px] text-blue-deep md:text-[76px]">
            Everyday life,
            <br />
            made easier.
          </h2>
          <p className="mt-5 max-w-md text-[17px] leading-7 text-ink">
            Shopping lists, daily check-ins and points for eligible purchases: all together with Chappi.
          </p>
          <div className="mt-8">
            <ExploreButton />
          </div>
        </div>
        <div className="flex justify-center md:justify-end">
          <PhonePreview />
        </div>
      </div>
    </section>
  );
}

// An illustration of the Chappi experience.
function PhonePreview() {
  const pills = [
    { label: 'Shopping', x: 32, y: 44, tilt: -9, cls: 'bg-white text-blue ring-4 ring-yellow' },
    { label: 'People', x: 70, y: 49, tilt: 14, cls: 'bg-zobo text-white ring-4 ring-white' },
    { label: 'Rewards', x: 34, y: 57, tilt: -4, cls: 'bg-yellow text-blue-deep' },
    { label: 'Community', x: 64, y: 63.5, tilt: -22, cls: 'bg-ugu text-ink ring-4 ring-white' },
  ];
  return (
    <div className="relative h-[520px] w-[256px] overflow-hidden rounded-[40px] bg-blue shadow-[0_0_0_10px_#0B1640,0_24px_60px_rgba(11,22,64,0.35)]" aria-label="Illustration of the Chappi app" role="img">
      <Swirl width={390} height={844} cy={0.52} arms={20} twist={1.5} armClass="fill-yellow" className="absolute inset-0 h-full w-full" />
      <div className="absolute inset-x-0 top-0 flex h-[30%] items-end justify-center bg-blue pb-6">
        <img src={asset("/brand/chappi-logo-white.png")} alt="" className="w-[60%]" />
      </div>
      {pills.map((p) => (
        <span
          key={p.label}
          className={`pill absolute px-4 py-2 text-[14px] shadow-sticker ${p.cls}`}
          style={{ left: `${p.x}%`, top: `${p.y}%`, translate: '-50% -50%', transform: `rotate(${p.tilt}deg)` }}
        >
          {p.label}
        </span>
      ))}
      <div className="absolute inset-x-0 bottom-0 flex h-[20%] items-center bg-blue px-5">
        <span className="btn-primary min-h-[48px] w-full text-[15px]">Get started</span>
      </div>
    </div>
  );
}

function Footer() {
  return (
    <footer className="bg-ink py-14 text-white/80">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <img src={asset("/brand/chappi-logo-white.png")} alt="Chappi" className="h-8 w-auto" />
          <p className="mt-4 max-w-xs text-[15px] leading-6">Everyday life, made easier.</p>
        </div>
        <ul className="space-y-3 text-[15px]">
          <li><a href="#how" className="hover:text-yellow">How it works</a></li>
          <li><a href="#shoppers" className="hover:text-yellow">For shoppers</a></li>
          <li><a href="#merchants" className="hover:text-yellow">For merchants</a></li>
        </ul>
        <p className="text-[14px] leading-6">
          Chappi Retail Limited, a Ladja and Partners company.
          <br />
          chappi.store
        </p>
      </div>
    </footer>
  );
}

export default function App() {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-yellow focus:px-4 focus:py-2 focus:font-bold">
        Skip to content
      </a>
      <Nav />
      <main id="main">
        <Hero />
        <HowItWorks />
        <Shoppers />
        <Merchants />
        <About />
        <Community />
        <GetTheApp />
      </main>
      <Footer />
    </>
  );
}
