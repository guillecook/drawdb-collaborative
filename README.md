<div align="center">
  <sup>Special thanks to:</sup>
  <br>
  <a href="https://www.warp.dev/drawdb/" target="_blank">
    <img alt="Warp sponsorship" width="280" src="https://github.com/user-attachments/assets/c7f141e7-9751-407d-bb0e-d6f2c487b34f">
    <br>
    <b>Next-gen AI-powered intelligent terminal for all platforms</b>
  </a>
</div>

<br/>
<br/>

<div align="center">
    <img width="64" alt="drawDB logo" src="./src/assets/icon-dark.png">
    <h1>drawDB Collaborative</h1>
</div>

<h3 align="center">A self-hosted, real-time collaborative database schema editor.</h3>

<div align="center" style="margin-bottom:12px;">
    <a href="https://github.com/yms2772/drawdb-collaborative" style="display: flex; align-items: center;">
        <img src="https://img.shields.io/badge/Source-GitHub-grey?logo=github" alt="Source code"/>
    </a>
    <a href="./LICENSE" style="display: flex; align-items: center;">
        <img src="https://img.shields.io/badge/License-AGPL--3.0-blue" alt="AGPL-3.0 license"/>
    </a>
</div>

<h3 align="center"><img width="700" style="border-radius:5px;" alt="drawDB screenshot demo" src="drawdb.png"></h3>

drawDB Collaborative is an unofficial fork of
[drawDB](https://github.com/drawdb-io/drawdb). It adds centralized SQLite
storage and real-time WebSocket collaboration while retaining drawDB's
browser-based ERD editing and SQL import/export features.

This fork is independently maintained and is not affiliated with or endorsed
by the original drawDB maintainers.

Key additions include:

- Centralized diagram storage backed by SQLite
- Real-time table movement and editing between participants
- Participant presence and viewport-aware collaborative cursors
- Optimistic version checks that prevent stale clients from overwriting changes
- A single-container setup for the frontend, API, WebSocket server, and storage

## Getting Started

### Local Development

```bash
git clone https://github.com/guillecook/drawdb-collaborative.git
cd drawdb-collaborative
npm install
DEV_USER_EMAIL=developer@example.com npm run dev
```

This starts both the Vite frontend on port `5173` and the API/WebSocket server
on port `3000`. Use `npm run dev:client` or `npm run dev:server` when only one
side is needed.

### Build

```bash
git clone https://github.com/guillecook/drawdb-collaborative.git
cd drawdb-collaborative
npm install
npm run build
```

### Docker Build

```bash
docker compose up --build
```

Open `http://localhost:3000`. The single application container serves the
frontend, diagram API, WebSocket collaboration endpoint, and SQLite storage.
The Compose configuration persists the database in the `drawdb-data` volume.

### Collaborative self-hosting

Diagrams are stored centrally in SQLite; IndexedDB is not used for diagram
storage. `DATABASE_PATH` controls the database location and defaults to
`./data/drawdb.sqlite` outside the container. Diagram URLs use
`/diagrams/:diagramId`, and everyone opening the same URL joins the same live
session automatically.

The application exposes:

- `GET|POST /api/diagrams`
- `GET|PUT|DELETE /api/diagrams/:diagramId`
- `/ws/diagrams/:diagramId` (WebSocket)

Snapshot saves are debounced and guarded by an optimistic version. Stale
clients receive the current snapshot instead of silently overwriting it.
Reconnects send the last known version and converge on the server snapshot.

When running behind a reverse proxy, forward `X-Forwarded-For` and
`X-Forwarded-Proto`, and allow WebSocket `Upgrade`/`Connection` headers on the
`/ws` path. The browser derives `ws://` or `wss://` from the current origin, so
no public hostname or `localhost` value is required in production.

## Contributing

Please see [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines.

## License and source availability

This project is distributed under the
[GNU Affero General Public License v3.0](LICENSE). It is based on
[drawDB](https://github.com/drawdb-io/drawdb), which is also distributed under
the GNU AGPL v3.0.

If you interact with a deployed, modified version of this application over a
network, you are entitled to receive the Corresponding Source for that version
under section 13 of the GNU AGPL. The source for this version is available at:

https://github.com/guillecook/drawdb-collaborative

Copyright and attribution notices from the original project are retained. See
the repository history for changes made by this fork.

## Upstream project

- Original source: [drawdb-io/drawdb](https://github.com/drawdb-io/drawdb)
- Original project website: [drawdb.app](https://drawdb.app/)
- Upstream community: [Discord](https://discord.gg/BrjZgNrmR6)

### Verified collaboration and revision history

Set `CF_ACCESS_ISSUER` to your Cloudflare Access team URL, `CF_ACCESS_AUD` to this application's audience tag, and `APP_ORIGIN` to the public origin, including the scheme. Docker Compose reads these values from `.env`; copy `.env.sample` and replace its examples before starting. The server validates Access signatures, issuer, audience and expiry for API calls and WebSocket upgrades. The public origin must match browser WebSocket requests. Configure the tunnel's Access validation with the same team and application audience, and bind the container port to loopback when using a local tunnel.

For local development, export `DEV_USER_EMAIL=developer@example.com` before `npm run dev`. This explicit development identity is accepted only when `NODE_ENV` is different from `production`. To exercise multiple accounts, use signed test identities or separate local backend instances. Production requires Cloudflare configuration and signed user credentials.

The timeline shows saved revisions, verified email addresses and server timestamps displayed in the viewer's timezone. Each cursor shows its owner's email. The connected list counts each account once per diagram while keeping individual connections for cursors and edit locks. Access expiry closes existing sockets so the browser reconnects through authentication.

Restoring a version creates a new revision containing that version's complete diagram. Expand the restore entry to inspect the versions it replaced. Individual structural changes can be reapplied after previewing them. The server checks their original values and dependencies against the current diagram. Conflicting or ambiguous historical changes require recovering the necessary parent first or restoring a complete version. A local draft is retained when a remote update arrives during editing; download the draft before loading the shared version, especially if browser storage reports an error.

Existing SQLite databases are migrated on startup. Their current version becomes the initial history entry with unknown author; older overwritten contents cannot be reconstructed. Revisions are retained until their diagram is deleted. Back up the database before upgrading and monitor the volume size as revisions accumulate.

For an upgrade, use SQLite's online backup command against the configured `DATABASE_PATH` (for example `sqlite3 /path/drawdb.sqlite ".backup /path/drawdb-before-history.sqlite"`). Check the backup with `sqlite3 /path/drawdb-before-history.sqlite "PRAGMA integrity_check;"`, expecting `ok`. Start the new image against a separate copy and verify that the current diagram version and contents match, its initial timeline author is unknown, and a test edit, restore and reapply succeed. Deploy the new image with the three Access variables after validating the copy. Rollback uses the previous image and the pre-upgrade backup. A plain copy of a running WAL database can omit committed data; use the online backup command or stop the application before copying the database and its WAL files.
