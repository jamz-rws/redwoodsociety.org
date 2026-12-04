# Redwood Society

The public site for the Redwood Society. It is a static React app, prerendered to HTML and published with GitHub Pages.

The site is Vite and React, with one HTML file per page. `src/`, `db/`, and `etc/` are reserved for a backend, a database, and a server deploy. Nothing there runs today.

## Develop

Node is the version in `.nvmrc`. With [nvm](https://github.com/nvm-sh/nvm): `nvm install`.

```sh
make setup    # npm ci
make dev      # http://localhost:5173
make build    # static files in build/web
make test
make check    # lint, types, format
```

`make` with no target lists these.

## GitHub Pages

[`.github/workflows/pages.yml`](.github/workflows/pages.yml) publishes `build/web` on every push to `main`. In the repository settings, set Pages to **GitHub Actions**.

`web/public/CNAME` sets the custom domain to `redwoodsociety.org`. Point the domain's DNS at GitHub Pages. Until that answers, the site is also at `https://<owner>.github.io/redwoodsociety.org/`, which needs a build with `BASE_PATH=/redwoodsociety.org/`. The workflow publishes the domain build (`BASE_PATH=/`).

## Layout

| Path   | What it is              |
| ------ | ----------------------- |
| `web/` | The site                |
| `src/` | Backend, stub           |
| `db/`  | Database, stub          |
| `etc/` | Server deployment, stub |

The code is [MIT-0](LICENSE).
