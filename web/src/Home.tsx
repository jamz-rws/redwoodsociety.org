import { href } from "./page";

const SUBSTACK = "https://redwoodsociety.substack.com/";
const KRWS = "https://rss.com/podcasts/krws/";
const KRWS_INTRO = "https://rss.com/podcasts/krws/3300379/";

export function Home() {
  return (
    <header className="hero">
      <h1 className="emblem">
        <img
          src={href("/redwoodsociety.jpg")}
          alt="The Redwood Society"
          width={1800}
          height={1200}
        />
      </h1>
      <div className="statement">
        <p className="lede">
          The Redwood Society is a Northern California affiliate of{" "}
          <a href="https://theoldgloryclub.com/">the Old Glory Club</a> and we are dedicated to
          preserving the culture, traditions, and ecology of the Golden State.
        </p>
        <p>
          Drawing inspiration from the towering California redwoods, we embody resilience, strength,
          and constancy, honoring the legacy of pioneers who shaped the West.
        </p>
        <p>
          We are committed to uplifting our communities, fostering new leaders, and advancing the
          cause of our people.
        </p>
        <p>
          Rooted in tradition yet striving for greatness, we stand tall like the redwoods. Like a
          new tree rising from a fallen one, we strive to build a strong legacy with unwavering
          resolve.
        </p>
      </div>
      <hr />
      <div className="way">
        <p>
          <span className="verb">Read</span>
          <span>
            articles on <a href={SUBSTACK}>Substack</a>
          </span>
        </p>
        <p>
          <span className="verb">Listen</span>
          <span>
            to the <a href={KRWS_INTRO}>introduction</a> on{" "}
            <a href={KRWS}>KRWS - West Coast Radio</a>
          </span>
        </p>
        <p>
          <span className="verb">Scroll</span>
          <span>
            on X at <a href="https://x.com/RedwoodSociety">@RedwoodSociety</a>
          </span>
        </p>
        <p>
          <span className="verb">Join</span>
          <span>
            by emailing{" "}
            <a href="mailto:redwoodsociety@proton.me">
              redwoodsociety@
              <wbr />
              proton.me
            </a>
          </span>
        </p>
      </div>
    </header>
  );
}
