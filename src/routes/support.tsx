import { createFileRoute, Link } from "@tanstack/react-router";
import { ContactLine, InfoPage, InfoSection } from "@/components/info-page.tsx";

export const Route = createFileRoute("/support")({
  ssr: true,
  head: () => ({ meta: [{ title: "Support — KAMI" }] }),
  component: SupportPage,
});

function SupportPage() {
  return (
    <InfoPage
      title="Support"
      intro={<p>Help with KAMI on the web and on iPhone, and how to get in touch.</p>}
    >
      <InfoSection title="Get in touch">
        <p>
          Tell us what you were doing, what happened, and which device and version you use. The
          version is at the bottom of Settings in the app.
        </p>
        <ContactLine />
      </InfoSection>

      <InfoSection title="An article didn't save properly">
        <p>
          Some sites block saving by link. Open the page on a computer and use the KAMI bookmarklet
          or browser extension there; it appears on your phone after the next sync.
        </p>
      </InfoSection>

      <InfoSection title="Something hasn't synced">
        <p>
          In the app, open Settings and tap Sync now. If changes are still waiting, Sync issues
          lists them and lets you try again.
        </p>
      </InfoSection>

      <InfoSection title="Report something on a shared shelf">
        <p>
          The person who made a shelf can remove anything on it and remove members, and you can
          leave a shelf at any time. To report offensive content or an abusive member, contact us
          with the name of the shelf and what is wrong. We can remove content and close accounts.
        </p>
      </InfoSection>

      <InfoSection title="Delete your account">
        <p>
          In the iPhone app, open Settings and choose Delete account. It removes your data and your
          sign-in for good, so export your library first if you want to keep it. The{" "}
          <Link to="/privacy" className="text-persimmon underline underline-offset-4">
            privacy policy
          </Link>{" "}
          says what is deleted.
        </p>
      </InfoSection>
    </InfoPage>
  );
}
