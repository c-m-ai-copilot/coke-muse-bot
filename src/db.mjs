import fs from 'node:fs';
import path from 'node:path';

/**
 * Storage layer:
 * - Uses Node 24 built-in `node:sqlite` (DatabaseSync) when available.
 * - Falls back cleanly to atomic JSON persistence on older Node versions (e.g., Node 18 CI/sandbox).
 */
export async function createStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  let DatabaseSync = null;
  try {
    const mod = await import('node:sqlite');
    DatabaseSync = mod.DatabaseSync;
  } catch {
    DatabaseSync = null;
  }

  if (DatabaseSync) {
    const dbPath = path.join(dataDir, 'muse-bot.sqlite');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        ip TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS dispatch_messages (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        cards_json TEXT NOT NULL DEFAULT '[]',
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        status TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bridge_agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at INTEGER NOT NULL
      );
    `);
    try { fs.chmodSync(dbPath, 0o600); } catch {}

    return {
      engine: 'node:sqlite',
      getSession(token) {
        return db.prepare('SELECT * FROM sessions WHERE token = ?').get(token) || null;
      },
      saveSession(s) {
        db.prepare(
          'INSERT OR REPLACE INTO sessions (token, username, ip, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
        ).run(s.token, s.username, s.ip, s.created_at, s.expires_at);
      },
      deleteSession(token) {
        db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      },
      purgeExpiredSessions(now) {
        db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
      },
      listMessages(limit = 100) {
        const rows = db
          .prepare('SELECT * FROM dispatch_messages ORDER BY created_at ASC LIMIT ?')
          .all(limit);
        return rows.map((r) => ({
          id: r.id,
          role: r.role,
          text: r.text,
          cards: JSON.parse(r.cards_json || '[]'),
          meta: JSON.parse(r.meta_json || '{}'),
          created_at: r.created_at,
        }));
      },
      addMessage(msg) {
        db.prepare(
          'INSERT OR REPLACE INTO dispatch_messages (id, role, text, cards_json, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(
          msg.id,
          msg.role,
          msg.text,
          JSON.stringify(msg.cards || []),
          JSON.stringify(msg.meta || {}),
          msg.created_at
        );
      },
      updateMessageCardState(msgId, cardId, patch) {
        const row = db.prepare('SELECT cards_json FROM dispatch_messages WHERE id = ?').get(msgId);
        if (!row) return false;
        const cards = JSON.parse(row.cards_json || '[]');
        let changed = false;
        for (const c of cards) {
          if (c.id === cardId) {
            Object.assign(c, patch);
            changed = true;
          }
        }
        if (changed) {
          db.prepare('UPDATE dispatch_messages SET cards_json = ? WHERE id = ?').run(
            JSON.stringify(cards),
            msgId
          );
        }
        return changed;
      },
      clearMessages() {
        db.prepare('DELETE FROM dispatch_messages').run();
      },
      listAuditEvents(limit = 50) {
        return db
          .prepare('SELECT * FROM audit_events ORDER BY created_at DESC LIMIT ?')
          .all(limit);
      },
      addAuditEvent(evt) {
        db.prepare(
          'INSERT INTO audit_events (id, actor, action, target, status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(evt.id, evt.actor, evt.action, evt.target, evt.status, evt.detail, evt.created_at);
      },
      listBridgeAgents() {
        return db.prepare('SELECT * FROM bridge_agents ORDER BY created_at DESC').all();
      },
      saveBridgeAgent(agent) {
        db.prepare(
          'INSERT OR REPLACE INTO bridge_agents (id, name, kind, endpoint, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(agent.id, agent.name, agent.kind, agent.endpoint, agent.status || 'active', agent.created_at);
      },
      deleteBridgeAgent(id) {
        const res = db.prepare('DELETE FROM bridge_agents WHERE id = ?').run(id);
        return (res?.changes || 0) > 0;
      },
      close() {
        db.close();
      },
    };
  }

  // Fallback atomic JSON store for Node < 22.5
  const jsonPath = path.join(dataDir, 'muse-bot-store.json');
  let state = { sessions: {}, messages: [], auditEvents: [], bridgeAgents: [] };
  if (fs.existsSync(jsonPath)) {
    try {
      state = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    } catch {
      // keep clean state
    }
  }
  const persist = () => {
    const tmp = `${jsonPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, jsonPath);
  };

  return {
    engine: 'json-fallback',
    getSession(token) {
      return state.sessions[token] || null;
    },
    saveSession(s) {
      state.sessions[s.token] = s;
      persist();
    },
    deleteSession(token) {
      delete state.sessions[token];
      persist();
    },
    purgeExpiredSessions(now) {
      let changed = false;
      for (const [k, v] of Object.entries(state.sessions)) {
        if (v.expires_at <= now) {
          delete state.sessions[k];
          changed = true;
        }
      }
      if (changed) persist();
    },
    listMessages(limit = 100) {
      return state.messages.slice(-limit);
    },
    addMessage(msg) {
      state.messages.push(msg);
      if (state.messages.length > 200) state.messages = state.messages.slice(-200);
      persist();
    },
    updateMessageCardState(msgId, cardId, patch) {
      const msg = state.messages.find((m) => m.id === msgId);
      if (!msg || !Array.isArray(msg.cards)) return false;
      const card = msg.cards.find((c) => c.id === cardId);
      if (!card) return false;
      Object.assign(card, patch);
      persist();
      return true;
    },
    clearMessages() {
      state.messages = [];
      persist();
    },
    listAuditEvents(limit = 50) {
      return state.auditEvents.slice(-limit).reverse();
    },
    addAuditEvent(evt) {
      state.auditEvents.push(evt);
      if (state.auditEvents.length > 300) state.auditEvents = state.auditEvents.slice(-300);
      persist();
    },
    listBridgeAgents() {
      return state.bridgeAgents;
    },
    saveBridgeAgent(agent) {
      const idx = state.bridgeAgents.findIndex((a) => a.id === agent.id);
      if (idx >= 0) state.bridgeAgents[idx] = agent;
      else state.bridgeAgents.unshift(agent);
      persist();
    },
    deleteBridgeAgent(id) {
      const before = state.bridgeAgents.length;
      state.bridgeAgents = state.bridgeAgents.filter((a) => a.id !== id);
      if (state.bridgeAgents.length !== before) {
        persist();
        return true;
      }
      return false;
    },
    close() {},
  };
}
