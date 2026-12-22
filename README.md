# Redwood Society

The public site for the Redwood Society. It is a static React app, prerendered to HTML and served from our own server.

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

## Deploy

Merge to `main`. The server's repo, [jamz-rws/iac](https://github.com/jamz-rws/iac), looks for new commits here every 15 minutes, builds them, and puts them live. There is nothing to run.

## Layout

| Path   | What it is              |
| ------ | ----------------------- |
| `web/` | The site                |
| `src/` | Backend, stub           |
| `db/`  | Database, stub          |
| `etc/` | Server deployment, stub |

The code is [MIT-0](LICENSE).
