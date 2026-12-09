# Muse Bot (`coke-muse-bot`)

Mobile-first multi-agent orchestration workspace combining:

1. **Dispatch Chat Stream** (Muse-inspired single-column chat with inline interactive task cards)
2. **Agent Fleet View** (per-worker agent cards showing live status, load, version, and quick actions)
3. **Overview Dashboard** (KPI summary, filters, real-time event feed, and authenticated project previews)

## Architecture & Security Principles
- **Local-First Runtime**: Runs on the Mac host (`127.0.0.1:18082`) and connects to the local Agent Team orchestrator API (`AGENT_TEAM_API`).
- **Session Auth**: Username + `scrypt` password hash stored in a `0600` local `.env` (never committed), `HttpOnly` + `SameSite=Lax` + `Secure` cookies, IP rate limiting on login, and Origin validation on write requests.
- **VPS Forwarding Only**: Optional reverse SSH tunnel (`VPS 127.0.0.1:14320 -> Mac 127.0.0.1:18082`) behind Nginx HTTPS (`/muse-bot/`); no credentials, databases, or workspaces live on the VPS.
- **Public Repo Hygiene**: Never commit `.env`, SSH keys, API keys, cookies, or proprietary assets.
