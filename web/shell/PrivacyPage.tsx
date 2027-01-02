// What Glimpse stores and for how long. Every statement here is a commitment: change it only
// together with docs/PRIVACY.md and the code that keeps it.
import type { ReactNode } from "react";
import { CHOICE_MONTHS, MERGE_AFTER_DAYS, OTHER, RETENTION_MONTHS, SMALL_GROUP } from "../../src/analytics/contract";
import { APP_NAMES, BUILTIN_APPS } from "../../src/contract";
import "../settings.css";
import { Panel } from "../ui";

function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="facts">
      {items.map(([term, text]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PrivacyPage() {
  return (
    <>
      <Panel title="Web analytics" className="privacy">
        <p>
          Glimpse adds up daily totals. It keeps no record of a visit and no list of what one person did, for anyone, and no setting
          changes that.
        </p>
        <Facts
          items={[
            [
              "What can be counted",
              "Pages, referring websites, campaigns, countries, kinds of browser, system and device, seconds in view, visitors and visits, and events you declare. In Apps you choose for each: everyone, only with a yes, or never. The script applies your choice before it sends, and Glimpse applies it again on arrival.",
            ],
            [
              "What a total is",
              "A number for one app and one day; pageviews, visitors, visits and time are added up by the hour. Each list stands alone: nothing says which pages visitors from one country saw.",
            ],
            [
              "Counting a visitor once",
              "A nameless code, made from the IP address, the browser’s identification text and the app, with a random number that is new every UTC day and a secret key. Beside it stand only the five minutes it was last seen in, how many visits it made that day, whether a visit went beyond its first page and whether a yes was counted. The code and the random number are deleted in the first hour after midnight UTC.",
            ],
            [
              "Stored in the browser",
              `Nothing, until a visitor makes a choice. Then it is that choice: a yes or a no, asked again after ${CHOICE_MONTHS} months at the earliest unless you ask for something new, or that counting is off. Never an ID.`,
            ],
            [
              "Kept for",
              `${RETENTION_MONTHS} months. About ${MERGE_AFTER_DAYS} days after a month ends, a page, source, campaign, country or browser counted fewer than ${SMALL_GROUP} times in it is merged into “${OTHER}”. For 30 days: why messages were refused, as a number per day, and the last hostname that used an app’s key without being on its list.`,
            ],
            [
              "Small groups",
              `A list appears only when the chosen dates hold at least ${SMALL_GROUP} visits, or pageviews where visits are not counted. Agents see no value with fewer than ${SMALL_GROUP}.`,
            ],
            [
              "Deleting",
              "What you switch off can be deleted in the same step or later, and deleting an app deletes all of its totals. One person’s part cannot be taken out, because nothing in a total says whose it is. A database backup can hold deleted data for up to 30 days.",
            ],
            [
              "Visitors can check",
              "Every app has a public page, made from its settings, that says what is counted, what is planned and what has changed. It is linked in Apps, together with a text for your privacy page.",
            ],
          ]}
        />
      </Panel>
      <div className="grid-2 privacy">
        <Panel title="Never stored">
          <ul className="plain-list">
            <li>IP addresses and user-agent strings. They are used in memory for a moment, then discarded</li>
            <li>Full URLs and query strings, except campaign labels: utm_source, utm_medium, utm_campaign, ref and source</li>
            <li>Page titles, form input and free text in events. An event carries at most one value from your own list</li>
            <li>The full hostname of a referring website: usually only its main domain is sent</li>
          </ul>
          <p className="panel-note">
            Path parts that look like long IDs, tokens or email addresses are replaced before storage. Short IDs and names are not
            recognised. Where your addresses hold them, add a page rule in Apps, such as <code>/users/*</code>.
          </p>
          <p className="panel-note">
            Campaign labels are stored much as you write them. Do not put personal codes in campaign links.
          </p>
        </Panel>
        <Panel title="Turning it off">
          <ul className="plain-list">
            <li>
              On sites with the Glimpse script, add <code>#glimpse</code> to the address to open the visitor’s switch
            </li>
            <li>Global Privacy Control and Do Not Track stop counting altogether, also after a yes</li>
            <li>With Ask first, nothing is counted before a yes, and a no is as easy to give</li>
            <li>You can pause an app in Apps. This does not affect the metrics below</li>
            <li>Built-in apps can be paused, not deleted. They send a fixed / view only when the visitor enables Count visits in the app. The choice starts off and stays separate from usage analytics.</li>
          </ul>
        </Panel>
      </div>
      <Panel title="Product and health metrics" className="privacy" note={BUILTIN_APPS.map((a) => APP_NAMES[a]).join(", ")}>
        <p>
          Performance, Usage, Storage and the diagnostics on Issues use daily totals that these apps send themselves.
          They are separate from web analytics and have stricter limits.
        </p>
        <Facts
          items={[
            [
              "Basic",
              "API counts, errors, coarse latency and visible app starts. OpenZCAD Beta and Stable also report total cloud accounts and active web logins.",
            ],
            [
              "After opt-in",
              "Allowlisted feature categories, CAD operation kinds, workflow steps, diagnostic codes, ranges of size, part count and lattice cells, coarse timing distributions and OpenFEA solver outcomes. OpenZCAD cloud totals and account activity counts need a separate account permission that expires after 30 days.",
            ],
            [
              "New events",
              "An app can send Glimpse its own list of what it counts after opt-in; OpenLattice3D is the first. An event or value that is new on it waits in Apps until a person approves it, and nothing about it is stored before.",
            ],
            [
              "Never included",
              "Model contents, geometry, filenames, project names, emails, account or project IDs, URLs, raw messages or stacks, cookies, fingerprints, visitor IDs, session IDs or individual histories. Data stays separate per app; OpenZCAD Beta and Stable are separate apps.",
            ],
            [
              "Withdrawing",
              "In the app: OpenZCAD Settings → Privacy, OpenFEA Storage, or OpenLattice3D’s analytics setting. Account statistics are revoked separately in OpenZCAD Settings → Privacy. This stops future collection in that scope; totals already added up cannot be traced back to remove one person. Do Not Track and Global Privacy Control stop browser sending, while the account permission lasts until withdrawn or expired.",
            ],
            [
              "Reading the numbers",
              "Account snapshots show the latest totals in range. Workspace sessions include reloads and repeat visits, and delivery can fail. Unknown, not received and unsupported do not mean zero. There is no count of unique anonymous users, and combined views do not track people across apps.",
            ],
            [
              "Reports",
              "Optional reports contain only counts from the current opted-in page. Users download and review them before choosing to share. Reports opened here stay in this page and are never uploaded or added to service statistics.",
            ],
            ["Kept for", "90 UTC days."],
          ]}
        />
      </Panel>
      <div className="privacy privacy-more">
        <Panel title="Issue inbox">
          <p>
            Worker errors and scans that Cloudflare reports. Stored are the Worker's name, a title, the error type, up
            to 15 stack frames, counts, times and your notes. Email and IP addresses, tokens and long IDs are removed
            first; a name in an error message is not recognised. Closed issues are deleted 90 days after they were last
            seen. Open ones stay.
          </p>
        </Panel>
        <Panel title="Infrastructure costs">
          <p>
            Costs is authorized separately by the owner. It stores infrastructure resource names and
            IDs, app mappings, aggregate usage and costs for up to 400 days. It does not collect
            customer identities or model data. Public demo data is fictional.
          </p>
        </Panel>
        <Panel title="Consent rules still apply">
          <p>
            Collecting without cookies is not automatically exempt from consent rules. Before you
            switch collection on, review the audience and jurisdiction, the notices and how long the
            infrastructure keeps data. This dashboard does not certify legal compliance.
          </p>
        </Panel>
      </div>
    </>
  );
}
