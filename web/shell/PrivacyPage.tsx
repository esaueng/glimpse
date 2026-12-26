// What Glimpse stores and for how long. Every statement here is a commitment: change it only
// together with docs/PRIVACY.md and the code that keeps it.
import type { ReactNode } from "react";
import { BASIC_RETENTION_DAYS, DETAILED_RETENTION_DAYS } from "../../src/analytics/contract";
import { APP_NAMES, BUILTIN_APPS } from "../../src/contract";
import "../settings.css";
import { levels, Panel } from "../ui";

const rows: [string, ReactNode, ReactNode][] = [
  ["Who", "Every visitor", "Only people who opt in on your site, and only if you turn it on for the app"],
  [
    "Recognised by",
    "A one-way hash with a random salt. The salt changes every UTC day and is then deleted.",
    "A random ID in that browser, for that app only",
  ],
  [
    "Collected",
    "Page path, referring site, campaign, country, browser, system, device type and event names",
    "Also event details, returning visits, journeys with times, language, screen size, app version and region",
  ],
  ["Time", "The hour of each event; start and end of the visit", "The exact time"],
  [
    "Stored in the browser",
    "Nothing",
    "The opt-in choice, its time and the random ID. After opting out, the ID and the time of the opt-out stay only until the deletion is confirmed",
  ],
  [
    "Kept for",
    `${BASIC_RETENTION_DAYS} days`,
    `${DETAILED_RETENTION_DAYS} days. The details are then erased and the visit stays as a basic visit until day ${BASIC_RETENTION_DAYS}`,
  ],
  [
    "Erasing",
    "Not possible for one person, because Glimpse has no way to find their visits. The daily salt is deleted, but a database backup can bring it back for up to 30 days",
    <>
      Opting out (<code>glimpse.optOut()</code>) deletes everything stored for that ID. After{" "}
      {DETAILED_RETENTION_DAYS} days the ID is gone, so what is left of older visits cannot be found
    </>,
  ],
];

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
      <Panel title="Web analytics">
        <table className="compare">
          <thead>
            <tr>
              <th>
                <span className="sr-only">Topic</span>
              </th>
              <th scope="col">{levels.basic.label}</th>
              <th scope="col">{levels.detailed.label}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([topic, basic, detailed]) => (
              <tr key={topic}>
                <th scope="row">{topic}</th>
                <td data-label="Basic">
                  <span>{basic}</span>
                </td>
                <td data-label="Detailed">
                  <span>{detailed}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <div className="grid-2 privacy">
        <Panel title="Never stored, at either level">
          <ul className="plain-list">
            <li>IP addresses and user-agent strings. They are used in memory to make the daily hash, then discarded</li>
            <li>Full URLs and query strings, except campaign fields</li>
            <li>Page titles and form input</li>
          </ul>
          <p className="panel-note">
            Path parts that look like long IDs, tokens or email addresses are replaced before storage. Short
            IDs and names are not recognised, so keep them out of your addresses.
          </p>
          <p className="panel-note">
            Event names and campaign fields are checked less strictly, and the referring site is stored with its
            full hostname. Do not use personal codes in campaign links.
          </p>
        </Panel>
        <Panel title="Turning it off">
          <ul className="plain-list">
            <li>Global Privacy Control and Do Not Track stop both levels</li>
            <li>Visitors can opt out of detailed collection at any time</li>
            <li>You can pause an app, or turn off its detailed level, in Apps. This does not affect the metrics below</li>
            <li>Deleting an app deletes all of its visits and events. Built-in apps can be paused, not deleted</li>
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
              "API counts, errors and coarse latency. OpenZCAD Beta and Stable also report total cloud accounts, active web logins and visible app starts.",
            ],
            [
              "After opt-in",
              "Allowlisted feature categories, CAD operation kinds, workflow steps, diagnostic codes, ranges of size, part count and lattice cells, coarse timing distributions and OpenFEA solver outcomes. OpenZCAD cloud totals and account activity counts need a separate account permission that expires after 30 days.",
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
