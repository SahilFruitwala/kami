import { createFileRoute } from "@tanstack/react-router";
import { ContactLine, ExternalLink, InfoPage, InfoSection } from "@/components/info-page.tsx";

export const Route = createFileRoute("/privacy")({
  ssr: true,
  head: () => ({ meta: [{ title: "Privacy Policy — KAMI" }] }),
  component: PrivacyPage,
});

// Keep this true: every service that receives user data is listed under "Who else handles it".
// When a feature starts sending data somewhere new, add it here and update the date.
function PrivacyPage() {
  return (
    <InfoPage
      title="Privacy Policy"
      intro={
        <>
          <p>
            This covers KAMI on the web, the KAMI app for iPhone and the browser extension. In
            short: KAMI keeps what you save so you can read it. It has no ads, no analytics and no
            tracking, and it doesn't sell your data.
          </p>
          <p className="mt-3 text-sm text-ink-muted">Last updated: December 29, 2026</p>
        </>
      }
    >
      <InfoSection title="What KAMI collects">
        <ul>
          <li>
            <strong>Your account:</strong> your name, email address, profile picture and a user ID,
            from the sign-in method you choose.
          </li>
          <li>
            <strong>What you save:</strong> links, article text and images, highlights, notes, tags,
            folders, collections, shelves, and your Compass goals and check-ins.
          </li>
          <li>
            <strong>How far you have got:</strong> progress in books and series, your place in
            audio, and when you archived an article.
          </li>
          <li>
            <strong>Settings:</strong> such as your Kindle address, if you add one.
          </li>
          <li>
            <strong>Technical records:</strong> our hosting and sign-in providers log requests,
            including IP addresses, to run and protect the service.
          </li>
        </ul>
        <p>
          All of it is used to provide KAMI to you and to keep it secure. None of it is used for
          advertising. The app also keeps a copy of your library on your phone so it works offline,
          and clears it when you sign out.
        </p>
      </InfoSection>

      <InfoSection title="Who else handles it">
        <p>
          KAMI uses these services to work. They receive only what their job needs, act on our
          behalf or under their own privacy terms, and must protect your data at least as well as
          this policy does. Some are used only when you use the feature named.
        </p>
        <ul>
          <li>
            <strong>Clerk</strong>: sign-in and account details.
          </li>
          <li>
            <strong>Vercel</strong>, a hosted PostgreSQL database, <strong>Upstash</strong> and{" "}
            <strong>Cloudflare</strong>: hosting, storage and caching.
          </li>
          <li>
            <strong>OpenRouter</strong> and the companies whose models it runs, such as DeepSeek, or{" "}
            <strong>Google</strong> (Gemini): article text, for the AI features below.
          </li>
          <li>
            <strong>Deepgram</strong>: article text, when you create audio of an article.
          </li>
          <li>
            <strong>TMDB</strong>, <strong>Open Library</strong> and <strong>Google Places</strong>:
            what you type when you search for a film, series, book or place. Google's use is covered
            by the{" "}
            <ExternalLink href="https://policies.google.com/privacy">
              Google Privacy Policy
            </ExternalLink>
            .
          </li>
          <li>
            <strong>The sites you save</strong>, <strong>Firecrawl</strong> and the{" "}
            <strong>Internet Archive</strong>: the address of a page or image, to fetch it. The
            request comes from our server, without your name or account.
          </li>
          <li>
            <strong>Resend</strong> and <strong>Amazon</strong>: the article and your Kindle
            address, when you send something to Kindle.
          </li>
        </ul>
        <p>We may also disclose data when the law requires it.</p>
      </InfoSection>

      <InfoSection title="AI features">
        <p>
          AI features summarize, tag, file and tidy articles. They are off unless they have been
          turned on for your account. The iPhone app also asks for your permission before it lets
          your articles be sent to an AI service, and you can withdraw it at any time in Settings
          under AI features. Your account name and email are not part of what is sent.
        </p>
      </InfoSection>

      <InfoSection title="Shared shelves">
        <p>
          If you join or make a shared shelf, its members see your name, what you add to it and your
          activity on it. They don't see your email address or anything else in your library.
        </p>
      </InfoSection>

      <InfoSection title="Keeping and deleting your data">
        <p>KAMI keeps your data for as long as you have an account. You can:</p>
        <ul>
          <li>delete any article, highlight, note or shelf item as you go;</li>
          <li>export your library from Settings;</li>
          <li>
            delete your account in the iPhone app, under Settings, Delete account. This removes your
            library, highlights, shelves, Compass, audio and sign-in right away.
          </li>
        </ul>
        <p>
          If you can't use the app, ask us to delete your account instead. Things you added to
          someone else's shared shelf stay there without your name. Copies of images from saved web
          pages are stored without any link to who saved them and may remain, and deleted data can
          stay in database backups and provider logs until those expire.
        </p>
      </InfoSection>

      <InfoSection title="Children">
        <p>KAMI is not meant for children under 13, and we don't knowingly collect their data.</p>
      </InfoSection>

      <InfoSection title="Changes and questions">
        <p>If this policy changes, the new version is posted here with a new date.</p>
        <ContactLine />
      </InfoSection>
    </InfoPage>
  );
}
