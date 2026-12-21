import { Show } from "@clerk/nextjs";
import Link from "next/link";
import { buttonProps } from "@/components/ui/button";

// Hotlinked from Scryfall's image CDN (their guidelines permit this with
// artist credit, which the footer carries). Fixed width/height reserve the
// layout so the fan never shifts while images load.
const HERO_CARDS = [
  {
    name: "Krenko, Mob Boss",
    artist: "Lie Setiawan",
    src: "https://cards.scryfall.io/normal/front/8/2/824b2d73-2151-4e5e-9f05-8f63e2bdcaa9.jpg?1783909065",
  },
  {
    name: "Atraxa, Praetors' Voice",
    artist: "Victor Adame Minguez",
    src: "https://cards.scryfall.io/normal/front/d/0/d0d33d52-3d28-4635-b985-51e126289259.jpg?1783930136",
  },
  {
    name: "The Ur-Dragon",
    artist: "Jaime Jones",
    src: "https://cards.scryfall.io/normal/front/1/0/10d42b35-844f-4a64-9981-c6118d45e826.jpg?1783915607",
  },
];

const FEATURES = [
  {
    symbol: "G",
    title: "Build around your commander",
    body: "Ask for ramp, removal, or synergy pieces and get suggestions that respect your color identity — no off-color surprises.",
  },
  {
    symbol: "W",
    title: "Approve every change",
    body: "Suggestions arrive as a clear add/remove diff. Nothing touches your deck until you click Approve.",
  },
  {
    symbol: "U",
    title: "Tune with real analysis",
    body: "Check your mana base, find combos you already own, and swap pricey staples for cheaper alternatives.",
  },
];

const STEPS = [
  { title: "Load a deck", body: "Pick a commander or paste a decklist from Moxfield or Archidekt." },
  { title: "Ask anything", body: "“What should I cut for more ramp?” — the agent searches, analyzes, and explains." },
  { title: "Approve the diff", body: "Review proposed changes card by card and apply them in one click." },
];

function PrimaryCta() {
  return (
    <Show
      when="signed-out"
      fallback={
        <Link href="/chat" {...buttonProps({ variant: "primary", size: "lg" })}>
          Open chat →
        </Link>
      }
    >
      <Link href="/sign-in" {...buttonProps({ variant: "primary", size: "lg" })}>
        Start building — it&apos;s free
      </Link>
    </Show>
  );
}

export default function Home() {
  return (
    <div className="landing">
      <header className="landing-nav">
        <span className="landing-brand">Magic the Agent</span>
        <Show
          when="signed-out"
          fallback={
            <Link href="/chat" {...buttonProps({ variant: "ghost", size: "sm" })}>
              Open chat
            </Link>
          }
        >
          <Link href="/sign-in" {...buttonProps({ variant: "ghost", size: "sm" })}>
            Sign in
          </Link>
        </Show>
      </header>

      <main>
        <section className="landing-hero" aria-labelledby="hero-title">
          <div className="landing-hero-copy">
            <p className="landing-eyebrow">AI deck assistant for Commander</p>
            <h1 id="hero-title">Build better Commander decks, one conversation at a time.</h1>
            <p className="landing-lede">
              Load your deck and ask anything. Magic the Agent finds synergies, checks your mana
              base, and proposes cuts — and you approve every change.
            </p>
            <div className="landing-ctas">
              <PrimaryCta />
              <a href="#how" {...buttonProps({ variant: "ghost", size: "lg" })}>
                See how it works
              </a>
            </div>
          </div>

          <div className="landing-fan">
            {HERO_CARDS.map((card, i) => (
              <img
                key={card.name}
                src={card.src}
                alt={card.name}
                width={488}
                height={680}
                // The center card is the LCP candidate.
                fetchPriority={i === 1 ? "high" : undefined}
                decoding="async"
              />
            ))}
          </div>
        </section>

        <section className="landing-section" aria-labelledby="features-title">
          <h2 id="features-title" className="landing-h2">
            Your co-pilot for every brew
          </h2>
          <ul className="landing-features">
            {FEATURES.map((f) => (
              <li key={f.title} className="landing-feature">
                <img
                  src={`https://svgs.scryfall.io/card-symbols/${f.symbol}.svg`}
                  alt=""
                  width={28}
                  height={28}
                  loading="lazy"
                />
                <h3>{f.title}</h3>
                <p>{f.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section id="how" className="landing-section landing-how" aria-labelledby="how-title">
          <div>
            <h2 id="how-title" className="landing-h2">
              How it works
            </h2>
            <ol className="landing-steps">
              {STEPS.map((s) => (
                <li key={s.title}>
                  <h3>{s.title}</h3>
                  <p>{s.body}</p>
                </li>
              ))}
            </ol>
          </div>

          {/* Static illustration of the in-chat proposal card. */}
          <figure className="landing-demo">
            <div className="landing-demo-bubble">What should I add to make Krenko hit harder?</div>
            <div className="landing-demo-card">
              <div className="landing-demo-label">Proposed changes</div>
              <div className="landing-demo-row" data-kind="remove">
                − Shock
              </div>
              <div className="landing-demo-row" data-kind="add">
                + Goblin Bombardment
                <small>Free sac outlet — every token becomes damage.</small>
              </div>
              <div className="landing-demo-row" data-kind="add">
                + Skirk Prospector
                <small>Turns a big Krenko swarm into a burst of mana.</small>
              </div>
              <div className="landing-demo-actions" aria-hidden="true">
                <span {...buttonProps({ variant: "primary", block: true })}>Approve</span>
                <span {...buttonProps({ variant: "ghost", block: true })}>Reject</span>
              </div>
            </div>
            <figcaption>Every change is a diff you approve.</figcaption>
          </figure>
        </section>

        <section className="landing-section landing-final" aria-labelledby="final-title">
          <h2 id="final-title" className="landing-h2">
            Ready to sleeve up?
          </h2>
          <PrimaryCta />
        </section>
      </main>

      <footer className="landing-footer">
        <p>
          Card images via <a href="https://scryfall.com">Scryfall</a>. Art by{" "}
          {HERO_CARDS.map((c) => c.artist).join(", ")}.
        </p>
        <p>
          Magic the Agent is unofficial Fan Content permitted under the Fan Content Policy. Not
          approved/endorsed by Wizards. Portions of the materials used are property of Wizards of
          the Coast. ©Wizards of the Coast LLC.
        </p>
      </footer>
    </div>
  );
}