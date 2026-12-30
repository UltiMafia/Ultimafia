# UltiMafia

Source code for [UltiMafia.com](https://ultimafia.com), the de facto successor
to EpicMafia and a website for playing chat Mafia online in the browser, with
real-time gameplay over WebSockets. Alongside hundreds of Mafia roles, it
offers over a dozen minigames and user-created setups, where players choose
the roles and settings for their own games.

## Quick start

**Prerequisites:** Git, Node.js 22.17.0, Docker Desktop running, and a
Firebase project (required for login).

Follow the [Local Setup Guide](docs/setup-local-guide.md) for the full
walkthrough, including Firebase. The short version for a returning contributor:

```bash
cp docs/server_env .env
cp docs/client_env react_main/.env
# Edit both .env files with your Firebase API keys (see the guide)

npm install
cd react_main && npm install && cd ..

docker compose -f docker-compose-core.yml -f docker-compose-dev.yml up -d
```

Open the site at the host you authorized in Firebase (**Authentication →
Settings → Authorized domains**). If you followed the guide, that is
`localhost` (Firebase allows it by default; `127.0.0.1` is not authorized), so:
**http://localhost:3001**: first-time login: http://localhost:3001/auth/login

Do not run scripts or commands with `sudo`; it causes permission problems.

Alternatives:

- **GitHub Codespaces (beginners):** [EZ setup guide](docs/setup-EZ-guide.md)
- **Frontend against a live backend:** [Remote backend guide](docs/setup-remote-backend.md)
- **Automated setup (Mac/Linux/Codespaces):** `bash totalsetup.sh`

Questions: ask in the [Discord server](https://discord.gg/C5WMFpYRHQ).
Troubleshooting: [Local Setup Guide: Troubleshooting](docs/setup-local-guide.md#troubleshooting).

## Tech stack

- **Backend:** Node.js 22.17.0, Express, PM2 (3 processes: games, www, chat)
- **Frontend:** React 17, Rsbuild, Material-UI, D3.js (in `react_main/`)
- **Database:** MongoDB 8.0 (Mongoose ODM), Redis 8.0 (sessions, game state, pub/sub)
- **Auth:** Firebase Auth + Passport.js (Discord, Google, Twitch, Steam)
- **Containerization:** Docker Compose

## Project structure

```
Games/        # Game engine
  core/       # Core classes: Game, Player, Role, Meeting, Action, Card, Effect, Item
  types/      # Game types other than Mafia (Mafia is under core/types/Mafia/)
routes/       # Express API endpoints
modules/      # Server modules (chat, redis, competitive, session, logging)
lib/          # Utilities (sockets, Translator, Utils)
db/           # MongoDB connection, Mongoose schemas, models
data/         # Game data (roles, modifiers, constants, Achievements)
react_main/   # Frontend React app
test/         # Mocha tests
docs/         # Setup guides, role creation guide, game mechanics docs
```

See `AGENTS.md` for the full layout, game event flow, and contribution
conventions for agents and contributors.

## Everyday commands

```bash
# Start / stop / logs (dev environment)
docker compose -f docker-compose-core.yml -f docker-compose-dev.yml up -d
docker compose -f docker-compose-core.yml -f docker-compose-dev.yml down
docker compose -f docker-compose-core.yml -f docker-compose-dev.yml logs --tail=30

# Backend tests
npm test

# Frontend (in react_main/)
npm start       # Rsbuild dev server (port 3001)
npm run build   # Production build
npm run lint    # ESLint
```

To remove build output from a checkout, see [Cleaning up a checkout](docs/cleanup.md).

## Documentation

- **Setup:** [Local](docs/setup-local-guide.md) ·
  [Codespaces](docs/setup-EZ-guide.md) ·
  [Remote backend](docs/setup-remote-backend.md) ·
  [Beginner guide](docs/setup-beginner-guide.md) ·
  [Bot games](docs/setup-bot-games.md) ·
  [Production](docs/setup-prod-instructions.md)
- **Roles and games:** [Role Creation Guide](docs/guide-role-creation.md) ·
  [Role Icon Guide](docs/guide-role-icons.md) ·
  [Core game mechanics](docs/info-core-game-mechanics.md) ·
  [Creating a new game](docs/info-create-new-game.md)
- **Reference:** [Sign in with Apple notifications](docs/apple-sign-in-notifications.md)

## Contributing

1. Fork the repository and make your changes.
2. Run the tests (`npm test`) and check the site locally.
3. Open a pull request targeted at the `master` branch.

## License and credits

Based on code by r3ndd from
[this repository](https://github.com/r3ndd/BeyondMafia-Integration), used under
the Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International
license (see `LICENSE`). It has been changed and is not affiliated with the
creator or the website that uses the original repository's code.

Music is by Fred: [@fredthemontymole](https://www.youtube.com/@fredthemontymole).
