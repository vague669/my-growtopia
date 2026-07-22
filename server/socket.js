const { pool } = require('./db');
const { verifySocketToken } = require('./auth');
const { ITEMS, STORE_ITEMS, randInt, craftResult, SEEDPACK_TABLE, LATHE_ONLY_RESULTS } = require('./items');
const { liveWorlds, tradeSessions } = require('./state');
const { DOOR_TX, DOOR_TY } = require('./worldgen');

const FLUSH_INTERVAL_MS = 6000;
const EMPTY_WORLD_EVICT_MS = 60000;

async function loadWorldIntoMemory(name) {
  if (liveWorlds.has(name)) return liveWorlds.get(name);
  const r = await pool.query(
    `SELECT w.*, u.username as owner_username FROM worlds w JOIN users u ON u.id = w.owner_id WHERE w.name=$1`,
    [name]
  );
  if (!r.rows.length) return null;
  const row = r.rows[0];
  const live = {
    id: row.id,
    ownerId: row.owner_id,
    ownerUsername: row.owner_username,
    tiles: row.tiles,
    plants: row.plants || [],
    drops: row.drops || [],
    locked: row.locked,
    lockType: row.lock_type,
    access: row.access || [],
    hits: new Map(),
    players: new Map(), // socketId -> {uid, username, x, y, dir, anim, worn}
    dirty: false,
    evictTimer: null,
  };
  liveWorlds.set(name, live);
  return live;
}

async function persistWorld(name) {
  const live = liveWorlds.get(name);
  if (!live || !live.dirty) return;
  live.dirty = false;
  await pool.query(
    `UPDATE worlds SET tiles=$1, plants=$2, drops=$3, locked=$4, lock_type=$5, access=$6, updated_at=now() WHERE id=$7`,
    [JSON.stringify(live.tiles), JSON.stringify(live.plants), JSON.stringify(live.drops), live.locked, live.lockType, JSON.stringify(live.access), live.id]
  );
}

async function persistUserRow(uid, patch) {
  const sets = [];
  const vals = [];
  let i = 1;
  for (const k of Object.keys(patch)) {
    sets.push(`${k}=$${i++}`);
    vals.push(typeof patch[k] === 'object' ? JSON.stringify(patch[k]) : patch[k]);
  }
  vals.push(uid);
  await pool.query(`UPDATE users SET ${sets.join(',')} WHERE id=$${i}`, vals);
}

function canBuildAt(live, uid, username) {
  if (!live.locked) return true;
  if (live.ownerId === uid) return true;
  return live.access.includes(username);
}

const REACH_TILES = 3; // karakterin etrafında kaç blok erişim mesafesi (sunucu tarafı doğrulama)
function inReach(live, socketId, tx, ty) {
  const p = live.players.get(socketId);
  if (!p) return false;
  const ptx = Math.floor(p.x / 32), pty = Math.floor(p.y / 32);
  return Math.abs(tx - ptx) <= REACH_TILES && Math.abs(ty - pty) <= REACH_TILES;
}

function invAdd(inventory, id, count) {
  const row = inventory.find(i => i.id === id);
  if (row) row.count += count; else inventory.push({ id, count });
}
function invRemove(inventory, id, count) {
  const row = inventory.find(i => i.id === id);
  if (!row || row.count < count) return false;
  row.count -= count;
  if (row.count <= 0) {
    const idx = inventory.indexOf(row);
    inventory.splice(idx, 1);
  }
  return true;
}

function attachSocketHandlers(io) {
  // periyodik flush: her açık dünyayı belli aralıklarla DB'ye yaz
  setInterval(() => {
    for (const name of liveWorlds.keys()) persistWorld(name).catch(console.error);
  }, FLUSH_INTERVAL_MS);

  io.on('connection', (socket) => {
    let ctx = null; // {uid, username, worldName}

    socket.on('auth:join', async ({ token, worldName }, ack) => {
      try {
        const payload = verifySocketToken(token);
        const uname = String(worldName || '').toUpperCase();
        const userRes = await pool.query('SELECT id, username, gems, inventory, worn, is_admin FROM users WHERE id=$1', [payload.uid]);
        if (!userRes.rows.length) return ack && ack({ error: 'Kullanıcı bulunamadı.' });
        const user = userRes.rows[0];

        const live = await loadWorldIntoMemory(uname);
        if (!live) return ack && ack({ error: 'Dünya bulunamadı.' });
        if (live.evictTimer) { clearTimeout(live.evictTimer); live.evictTimer = null; }

        // hayalet oturum temizliği: aynı kullanıcı başka bir socket ile hâlâ kayıtlıysa (hızlı çıkış/giriş,
        // sekme kapatma vb.) onu önce temizle ki oyuncu kendini "çoğalmış" görmesin
        for (const [wname, wlive] of liveWorlds) {
          for (const [sid, p] of wlive.players) {
            if (p.uid === user.id && sid !== socket.id) {
              wlive.players.delete(sid);
              io.to(`world:${wname}`).emit('player:leave', { id: sid });
              const staleSocket = io.sockets.sockets.get(sid);
              if (staleSocket) staleSocket.disconnect(true);
            }
          }
        }

        ctx = { uid: user.id, username: user.username, worldName: uname, isAdmin: user.is_admin };
        socket.join(`world:${uname}`);
        live.players.set(socket.id, {
          uid: user.id, username: user.username, x: 30 * 32, y: 5 * 32, dir: 1, anim: 'idle',
          worn: user.worn || {},
        });

        ack && ack({
          ok: true,
          you: { id: socket.id, uid: user.id, username: user.username, gems: user.gems, inventory: user.inventory, worn: user.worn, isAdmin: user.is_admin },
          world: {
            name: uname, ownerId: live.ownerId, ownerUsername: live.ownerUsername,
            locked: live.locked, lockType: live.lockType, access: live.access,
            tiles: live.tiles, plants: live.plants, drops: live.drops,
            isOwner: live.ownerId === user.id,
          },
          players: Array.from(live.players.entries())
            .filter(([sid]) => sid !== socket.id)
            .map(([sid, p]) => ({ id: sid, uid: p.uid, username: p.username, x: p.x, y: p.y, dir: p.dir, worn: p.worn })),
        });

        socket.to(`world:${uname}`).emit('player:join', {
          id: socket.id, uid: user.id, username: user.username, x: 30 * 32, y: 5 * 32, dir: 1, worn: user.worn,
        });
      } catch (e) {
        console.error('auth:join error', e.message);
        ack && ack({ error: 'Oturum geçersiz, tekrar giriş yap.' });
      }
    });

    socket.on('player:move', (data) => {
      if (!ctx) return;
      const live = liveWorlds.get(ctx.worldName);
      if (!live) return;
      const p = live.players.get(socket.id);
      if (!p) return;
      p.x = data.x; p.y = data.y; p.dir = data.dir; p.anim = data.anim;
      socket.to(`world:${ctx.worldName}`).emit('player:moved', { id: socket.id, x: p.x, y: p.y, dir: p.dir, anim: p.anim });
    });

    socket.on('block:break', async ({ tx, ty }, ack) => {
      if (!ctx) return;
      const live = liveWorlds.get(ctx.worldName);
      if (!live) return;
      if (ty < 0 || ty >= live.tiles.length || tx < 0 || tx >= live.tiles[0].length) return ack && ack({ error: 'Geçersiz konum.' });
      if (!inReach(live, socket.id, tx, ty)) return ack && ack({ error: 'Çok uzak.' });
      if (!canBuildAt(live, ctx.uid, ctx.username)) return ack && ack({ error: 'Bu dünya kilitli.' });

      const id = live.tiles[ty][tx];
      if (!id) return ack && ack({ ok: true, broken: false, empty: true });
      const def = ITEMS[id];
      if (!def || def.unbreak) return ack && ack({ ok: true, broken: false, unbreakable: true });

      const key = `${tx},${ty}`;
      const hits = (live.hits.get(key) || 0) + 1;
      if (hits < def.hp) {
        live.hits.set(key, hits);
        io.to(`world:${ctx.worldName}`).emit('block:hit', { tx, ty, hits, hp: def.hp });
        return ack && ack({ ok: true, broken: false, hits, hp: def.hp });
      }
      live.hits.delete(key);
      live.tiles[ty][tx] = null;
      live.dirty = true;

      if (id === 'worldlock') {
        live.locked = false; live.lockType = null; live.access = [];
        io.to(`world:${ctx.worldName}`).emit('world:lockChanged', { locked: false });
      }

      let drops = [];
      const mkDrop = (itemId, count) => ({ itemId, count, tx, ty, id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}` });
      if (def.gemDrop && Math.random() < 0.55) {
        drops.push(mkDrop('gem', randInt(def.gemDrop[0], def.gemDrop[1])));
      }
      if (!def.noBlockDrop && Math.random() < 0.35) {
        drops.push(mkDrop(id, 1));
      }
      if (def.seedDrop && Math.random() < (def.seedDropChance || 0)) {
        drops.push(mkDrop(def.seedDrop, 1));
      }
      drops.forEach(d => live.drops.push(d));

      io.to(`world:${ctx.worldName}`).emit('block:broken', { tx, ty, drops });
      ack && ack({ ok: true, broken: true, drops });
    });

    socket.on('block:place', async ({ tx, ty, itemId }, ack) => {
      if (!ctx) return;
      const live = liveWorlds.get(ctx.worldName);
      if (!live) return;
      if (ty < 0 || ty >= live.tiles.length || tx < 0 || tx >= live.tiles[0].length) return ack && ack({ error: 'Geçersiz konum.' });
      if (!inReach(live, socket.id, tx, ty)) return ack && ack({ error: 'Çok uzak.' });
      if (!canBuildAt(live, ctx.uid, ctx.username)) return ack && ack({ error: 'Bu dünya kilitli.' });
      if (live.tiles[ty][tx]) return ack && ack({ error: 'Burada zaten bir blok var.' });
      if (tx === DOOR_TX && ty === DOOR_TY) return ack && ack({ error: 'Buraya (çıkış kapısı) blok koyamazsın.' });
      const tileRect = { x1: tx * 32, y1: ty * 32, x2: tx * 32 + 32, y2: ty * 32 + 32 };
      for (const [sid, p] of live.players) {
        if (sid === socket.id) continue;
        const pRect = { x1: p.x - 10, y1: p.y - 16, x2: p.x + 10, y2: p.y + 16 };
        if (pRect.x1 < tileRect.x2 && pRect.x2 > tileRect.x1 && pRect.y1 < tileRect.y2 && pRect.y2 > tileRect.y1) {
          return ack && ack({ error: 'Burada bir oyuncu var, üzerine blok koyamazsın.' });
        }
      }
      const def = ITEMS[itemId];
      if (!def || (def.type !== 'block' && def.type !== 'lock')) return ack && ack({ error: 'Bu eşya yerleştirilemez.' });

      const userRes = await pool.query('SELECT inventory FROM users WHERE id=$1', [ctx.uid]);
      const inventory = userRes.rows[0].inventory;
      if (!invRemove(inventory, itemId, 1)) return ack && ack({ error: 'Envanterinde bu eşyadan yok.' });
      await persistUserRow(ctx.uid, { inventory });

      live.tiles[ty][tx] = itemId;
      live.dirty = true;
      if (itemId === 'worldlock') {
        live.locked = true; live.lockType = 'worldlock'; live.access = [];
        live.ownerId = ctx.uid; live.ownerUsername = ctx.username;
        await pool.query('UPDATE worlds SET owner_id=$1 WHERE id=$2', [ctx.uid, live.id]);
        io.to(`world:${ctx.worldName}`).emit('world:lockChanged', { locked: true, ownerId: live.ownerId, ownerUsername: live.ownerUsername });
      }
      io.to(`world:${ctx.worldName}`).emit('block:placed', { tx, ty, itemId });
      ack && ack({ ok: true, inventory });
    });

    socket.on('drop:collect', async ({ id }, ack) => {
      if (!ctx) return;
      const live = liveWorlds.get(ctx.worldName);
      if (!live) return;
      const idx = live.drops.findIndex(d => d.id === id);
      if (idx === -1) return ack && ack({ error: 'Drop artık orada değil.' });
      const drop = live.drops[idx];
      live.drops.splice(idx, 1);
      live.dirty = true;

      const userRes = await pool.query('SELECT gems, inventory FROM users WHERE id=$1', [ctx.uid]);
      let { gems, inventory } = userRes.rows[0];
      if (drop.itemId === 'gem') gems += drop.count;
      else invAdd(inventory, drop.itemId, drop.count);
      await persistUserRow(ctx.uid, { gems, inventory });

      io.to(`world:${ctx.worldName}`).emit('drop:removed', { id });
      ack && ack({ ok: true, gems, inventory });
    });

    socket.on('plant:seed', async ({ tx, ty, itemId }, ack) => {
      if (!ctx) return;
      const live = liveWorlds.get(ctx.worldName);
      if (!live) return;
      if (!inReach(live, socket.id, tx, ty)) return ack && ack({ error: 'Çok uzak.' });
      if (!canBuildAt(live, ctx.uid, ctx.username)) return ack && ack({ error: 'Bu dünya kilitli.' });
      const below = live.tiles[ty + 1] ? live.tiles[ty + 1][tx] : null;
      const belowDef = below && ITEMS[below];
      if (!belowDef || belowDef.type !== 'block') return ack && ack({ error: 'Tohum ancak toprak üzerine ekilir.' });
      if (live.tiles[ty][tx]) return ack && ack({ error: 'Burası dolu.' });
      if (live.plants.find(p => p.tx === tx && p.ty === ty)) return ack && ack({ error: 'Burada zaten bir bitki var.' });
      const def = ITEMS[itemId];
      if (!def || def.type !== 'seed') return ack && ack({ error: 'Bu bir tohum değil.' });

      const userRes = await pool.query('SELECT inventory FROM users WHERE id=$1', [ctx.uid]);
      const inventory = userRes.rows[0].inventory;
      if (!invRemove(inventory, itemId, 1)) return ack && ack({ error: 'Bu tohumdan yok.' });
      await persistUserRow(ctx.uid, { inventory });

      const plant = { tx, ty, seedId: itemId, plantedAt: Date.now() };
      live.plants.push(plant);
      live.dirty = true;
      io.to(`world:${ctx.worldName}`).emit('plant:added', plant);
      ack && ack({ ok: true, inventory });
    });

    socket.on('plant:break', async ({ tx, ty }, ack) => {
      if (!ctx) return;
      const live = liveWorlds.get(ctx.worldName);
      if (!live) return;
      if (!inReach(live, socket.id, tx, ty)) return ack && ack({ error: 'Çok uzak.' });
      const idx = live.plants.findIndex(p => p.tx === tx && p.ty === ty);
      if (idx === -1) return ack && ack({ error: 'Bitki yok.' });
      const plant = live.plants[idx];
      const seedDef = ITEMS[plant.seedId];
      const ready = Date.now() >= plant.plantedAt + seedDef.growSeconds * 1000;

      const key = `plant:${tx},${ty}`;
      const needed = ready ? 3 : 2;
      const hits = (live.hits.get(key) || 0) + 1;
      if (hits < needed) {
        live.hits.set(key, hits);
        io.to(`world:${ctx.worldName}`).emit('block:hit', { tx, ty, hits, hp: needed });
        return ack && ack({ ok: true, broken: false, hits, hp: needed });
      }
      live.hits.delete(key);
      live.plants.splice(idx, 1);
      live.dirty = true;

      const drops = [];
      const mkDrop = (itemId, count) => ({ itemId, count, tx, ty, id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}` });
      if (ready) {
        if (Math.random() < 0.6) drops.push(mkDrop('gem', randInt(seedDef.rarity, seedDef.rarity * 3)));
        if (Math.random() < 0.75) drops.push(mkDrop(seedDef.fruit, 1));
        if (Math.random() < 0.25) drops.push(mkDrop(plant.seedId, 1)); // bazen tohumun kendisi de geri düşer
      } else {
        if (Math.random() < 0.8) drops.push(mkDrop(plant.seedId, 1)); // olgunlaşmadan sökülünce çoğunlukla tohum geri düşer
      }
      drops.forEach(d => live.drops.push(d));

      io.to(`world:${ctx.worldName}`).emit('plant:removed', { tx, ty });
      io.to(`world:${ctx.worldName}`).emit('block:broken', { tx, ty, drops, isPlant: true });
      ack && ack({ ok: true, broken: true, drops });
    });

    socket.on('lock:addAccess', async ({ username }, ack) => {
      if (!ctx) return;
      const live = liveWorlds.get(ctx.worldName);
      if (!live || live.ownerId !== ctx.uid) return ack && ack({ error: 'Sadece sahibi ekleyebilir.' });
      const r = await pool.query('SELECT id, username FROM users WHERE username=$1', [String(username).toLowerCase()]);
      if (!r.rows.length) return ack && ack({ error: 'Kullanıcı bulunamadı.' });
      const uname = r.rows[0].username;
      if (!live.access.includes(uname)) live.access.push(uname);
      live.dirty = true;
      io.to(`world:${ctx.worldName}`).emit('world:accessUpdated', { access: live.access });
      ack && ack({ ok: true });
    });

    socket.on('store:buy', async ({ itemId }, ack) => {
      if (!ctx) return;
      const item = STORE_ITEMS.find(i => i.id === itemId);
      if (!item) return ack && ack({ error: 'Bu eşya markette yok.' });
      const userRes = await pool.query('SELECT gems, inventory FROM users WHERE id=$1', [ctx.uid]);
      let { gems, inventory } = userRes.rows[0];
      if (gems < item.price) return ack && ack({ error: 'Yeterli gemin yok.' });
      gems -= item.price;
      invAdd(inventory, itemId, item.qty || 1);
      await persistUserRow(ctx.uid, { gems, inventory });
      ack && ack({ ok: true, gems, inventory });
    });

    socket.on('admin:setgems', async ({ amount }, ack) => {
      if (!ctx || !ctx.isAdmin) return ack && ack({ error: 'Yetkin yok.' });
      const gems = Math.max(0, parseInt(amount) || 0);
      await persistUserRow(ctx.uid, { gems });
      ack && ack({ ok: true, gems });
    });

    socket.on('admin:giveitem', async ({ itemId, count }, ack) => {
      if (!ctx || !ctx.isAdmin) return ack && ack({ error: 'Yetkin yok.' });
      if (!ITEMS[itemId]) return ack && ack({ error: 'Böyle bir eşya yok.' });
      const userRes = await pool.query('SELECT inventory FROM users WHERE id=$1', [ctx.uid]);
      const inventory = userRes.rows[0].inventory;
      invAdd(inventory, itemId, Math.max(1, parseInt(count) || 1));
      await persistUserRow(ctx.uid, { inventory });
      ack && ack({ ok: true, inventory });
    });

    socket.on('item:openpack', async ({ itemId }, ack) => {
      if (!ctx) return;
      if (itemId !== 'seedpack') return ack && ack({ error: 'Bu eşya açılamaz.' });
      const userRes = await pool.query('SELECT inventory FROM users WHERE id=$1', [ctx.uid]);
      const inventory = userRes.rows[0].inventory;
      if (!invRemove(inventory, 'seedpack', 1)) return ack && ack({ error: 'Envanterinde Seed Pack yok.' });
      SEEDPACK_TABLE.forEach(entry => invAdd(inventory, entry.id, entry.count));
      await persistUserRow(ctx.uid, { inventory });
      ack && ack({ ok: true, inventory, opened: SEEDPACK_TABLE });
    });

    socket.on('craft:combine', async ({ itemIds }, ack) => {
      if (!ctx) return;
      if (!Array.isArray(itemIds) || itemIds.length < 2 || itemIds.length > 3) {
        return ack && ack({ error: '2 veya 3 eşya seçmelisin.' });
      }
      const result = craftResult(itemIds);
      if (!result) return ack && ack({ error: 'Bu eşyalar birleşmiyor (geçerli bir tarif değil).' });
      if (LATHE_ONLY_RESULTS.has(result)) {
        const live = liveWorlds.get(ctx.worldName);
        const p = live && live.players.get(socket.id);
        let nearLathe = false;
        if (p && live) {
          const ptx = Math.floor(p.x / 32), pty = Math.floor(p.y / 32);
          for (let dy = -3; dy <= 3 && !nearLathe; dy++) {
            for (let dx = -3; dx <= 3; dx++) {
              const ty = pty + dy, tx = ptx + dx;
              if (live.tiles[ty] && live.tiles[ty][tx] === 'lathe') { nearLathe = true; break; }
            }
          }
        }
        if (!nearLathe) return ack && ack({ error: 'Bu eşya için bir Torna Bloğu\'nun yanında olman lazım.' });
      }
      const userRes = await pool.query('SELECT inventory FROM users WHERE id=$1', [ctx.uid]);
      const inventory = userRes.rows[0].inventory;
      // önce hepsinin yeterli olduğunu kontrol et, sonra hepsini birden düş (yarım işlemi önlemek için)
      for (const id of itemIds) {
        const row = inventory.find(i => i.id === id);
        if (!row || row.count < 1) return ack && ack({ error: `${(ITEMS[id] || {}).name || id} yeterli değil.` });
      }
      itemIds.forEach(id => invRemove(inventory, id, 1));
      invAdd(inventory, result, 1);
      await persistUserRow(ctx.uid, { inventory });
      ack && ack({ ok: true, inventory, result });
    });

    socket.on('inventory:equip', async ({ itemId, equip }, ack) => {
      if (!ctx) return;
      const userRes = await pool.query('SELECT inventory, worn FROM users WHERE id=$1', [ctx.uid]);
      const inventory = userRes.rows[0].inventory;
      const worn = userRes.rows[0].worn || {};
      const def = ITEMS[itemId];
      if (!def || !def.wearable) return ack && ack({ error: 'Bu giyilemez.' });
      if (equip) {
        if (!invRemove(inventory, itemId, 1)) return ack && ack({ error: 'Envanterinde bu eşyadan yok.' });
        const previous = worn[def.type];
        if (previous && previous !== itemId) invAdd(inventory, previous, 1); // önceki giyilen eşya envantere geri dönsün
        worn[def.type] = itemId;
      } else {
        if (worn[def.type] !== itemId) return ack && ack({ error: 'Bu eşya zaten giyili değil.' });
        worn[def.type] = null;
        invAdd(inventory, itemId, 1);
      }
      await persistUserRow(ctx.uid, { inventory, worn });
      const live = liveWorlds.get(ctx.worldName);
      if (live) {
        const p = live.players.get(socket.id);
        if (p) { p.worn = worn; io.to(`world:${ctx.worldName}`).emit('player:wornChanged', { id: socket.id, worn }); }
      }
      ack && ack({ ok: true, worn, inventory });
    });

    socket.on('inventory:drop', async ({ itemId, count }, ack) => {
      if (!ctx) return;
      const live = liveWorlds.get(ctx.worldName);
      if (!live) return;
      const userRes = await pool.query('SELECT inventory FROM users WHERE id=$1', [ctx.uid]);
      const inventory = userRes.rows[0].inventory;
      const n = Math.max(1, parseInt(count) || 1);
      if (!invRemove(inventory, itemId, n)) return ack && ack({ error: 'Envanterinde bu kadar yok.' });
      await persistUserRow(ctx.uid, { inventory });

      const p = live.players.get(socket.id);
      const facing = p && p.dir ? p.dir : 1;
      const tx = p ? Math.floor(p.x / 32) + facing : 0, ty = p ? Math.floor(p.y / 32) : 0;
      const dropObj = { itemId, count: n, tx, ty, id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}` };
      live.drops.push(dropObj); live.dirty = true;
      io.to(`world:${ctx.worldName}`).emit('drop:spawned', dropObj);
      ack && ack({ ok: true, inventory });
    });

    socket.on('inventory:trash', async ({ itemId, count }, ack) => {
      if (!ctx) return;
      const userRes = await pool.query('SELECT inventory FROM users WHERE id=$1', [ctx.uid]);
      const inventory = userRes.rows[0].inventory;
      const n = Math.max(1, parseInt(count) || 1);
      if (!invRemove(inventory, itemId, n)) return ack && ack({ error: 'Envanterinde bu kadar yok.' });
      await persistUserRow(ctx.uid, { inventory });
      ack && ack({ ok: true, inventory });
    });

    socket.on('lock:removeAccess', async ({ username }, ack) => {
      if (!ctx) return;
      const live = liveWorlds.get(ctx.worldName);
      if (!live || live.ownerId !== ctx.uid) return ack && ack({ error: 'Sadece sahibi çıkarabilir.' });
      const uname = String(username).toLowerCase();
      live.access = live.access.filter(n => n !== uname);
      live.dirty = true;
      io.to(`world:${ctx.worldName}`).emit('world:accessUpdated', { access: live.access });
      ack && ack({ ok: true });
    });

    socket.on('chat:send', (data) => {
      if (!ctx) return;
      const text = String(data.text || '').slice(0, 140).trim();
      if (!text) return;
      const payload = { who: ctx.username, text, ts: Date.now() };
      if (data.channel === 'global') {
        io.emit('chat:message', { channel: 'global', ...payload });
      } else {
        io.to(`world:${ctx.worldName}`).emit('chat:message', { channel: 'world', ...payload });
      }
    });

    socket.on('trade:request', (data, ack) => {
      if (!ctx) return;
      const live = liveWorlds.get(ctx.worldName);
      if (!live) return;
      const targetSocketId = data && data.targetSocketId;
      const target = live.players.get(targetSocketId);
      if (!target) return ack && ack({ error: 'Oyuncu bulunamadı.' });
      if (targetSocketId === socket.id) return ack && ack({ error: 'Kendine trade isteği gönderemezsin.' });
      io.to(targetSocketId).emit('trade:incoming', { fromSocketId: socket.id, fromUsername: ctx.username });
      ack && ack({ ok: true });
    });

    socket.on('trade:accept', (data, ack) => {
      if (!ctx) return;
      const withSocketId = data && data.withSocketId;
      const live = liveWorlds.get(ctx.worldName);
      const otherPlayer = live && live.players.get(withSocketId);
      if (!otherPlayer) return ack && ack({ error: 'Karşı taraf artık burada değil.' });
      for (const s of tradeSessions.values()) {
        if ([s.socketA, s.socketB].includes(socket.id) || [s.socketA, s.socketB].includes(withSocketId)) {
          return ack && ack({ error: 'Zaten aktif bir trade var.' });
        }
      }
      const sessionId = `${withSocketId}_${socket.id}_${Date.now()}`;
      const session = {
        socketA: withSocketId, socketB: socket.id,
        usernameA: otherPlayer.username, usernameB: ctx.username,
        offerA: [], offerB: [], readyA: false, readyB: false, confirmedA: false, confirmedB: false, reviewPhase: false,
      };
      tradeSessions.set(sessionId, session);
      io.to(withSocketId).emit('trade:started', { sessionId, otherUsername: ctx.username, youAreA: true });
      io.to(socket.id).emit('trade:started', { sessionId, otherUsername: otherPlayer.username, youAreA: false });
      ack && ack({ ok: true, sessionId });
    });

    async function tradeSetItem(sessionId, itemId, count, ack) {
      const session = tradeSessions.get(sessionId);
      if (!session || !ctx) return ack && ack({ error: 'Trade oturumu bulunamadı.' });
      const isA = session.socketA === socket.id;
      if (!isA && session.socketB !== socket.id) return ack && ack({ error: 'Bu trade sana ait değil.' });
      const userRes = await pool.query('SELECT inventory FROM users WHERE id=$1', [ctx.uid]);
      const owned = userRes.rows[0].inventory.find(i => i.id === itemId);
      const n = Math.max(0, parseInt(count) || 0);
      if (n > 0 && (!owned || owned.count < n)) return ack && ack({ error: 'Envanterinde bu kadar yok.' });
      const offerKey = isA ? 'offerA' : 'offerB';
      session[offerKey] = session[offerKey].filter(i => i.id !== itemId);
      if (n > 0) session[offerKey].push({ id: itemId, count: n });
      session.readyA = false; session.readyB = false; session.reviewPhase = false;
      io.to(session.socketA).emit('trade:offerUpdated', { sessionId, offerA: session.offerA, offerB: session.offerB, readyA: false, readyB: false });
      io.to(session.socketB).emit('trade:offerUpdated', { sessionId, offerA: session.offerA, offerB: session.offerB, readyA: false, readyB: false });
      ack && ack({ ok: true });
    }
    socket.on('trade:setItem', ({ sessionId, itemId, count }, ack) => tradeSetItem(sessionId, itemId, count, ack));

    socket.on('trade:ready', ({ sessionId }, ack) => {
      const session = tradeSessions.get(sessionId);
      if (!session) return ack && ack({ error: 'Trade oturumu bulunamadı.' });
      const isA = session.socketA === socket.id;
      if (isA) session.readyA = true; else session.readyB = true;
      if (session.readyA && session.readyB) {
        session.reviewPhase = true; session.confirmedA = false; session.confirmedB = false;
        io.to(session.socketA).emit('trade:review', { sessionId, offerMine: session.offerA, offerTheirs: session.offerB, otherUsername: session.usernameA });
        io.to(session.socketB).emit('trade:review', { sessionId, offerMine: session.offerB, offerTheirs: session.offerA, otherUsername: session.usernameB });
      } else {
        io.to(session.socketA).emit('trade:offerUpdated', { sessionId, offerA: session.offerA, offerB: session.offerB, readyA: session.readyA, readyB: session.readyB });
        io.to(session.socketB).emit('trade:offerUpdated', { sessionId, offerA: session.offerA, offerB: session.offerB, readyA: session.readyA, readyB: session.readyB });
      }
      ack && ack({ ok: true });
    });

    socket.on('trade:confirm', async ({ sessionId }, ack) => {
      const session = tradeSessions.get(sessionId);
      if (!session || !session.reviewPhase) return ack && ack({ error: 'Trade oturumu bulunamadı.' });
      const isA = session.socketA === socket.id;
      if (isA) session.confirmedA = true; else session.confirmedB = true;
      if (!(session.confirmedA && session.confirmedB)) { ack && ack({ ok: true, waiting: true }); return; }

      // her iki tarafın da hâlâ teklif ettiği eşyalara sahip olduğunu doğrula (aradaki sürede harcamış olabilirler)
      const uidRes = await pool.query('SELECT id, username FROM users WHERE username=$1 OR username=$2', [session.usernameA.toLowerCase(), session.usernameB.toLowerCase()]);
      const uidA = uidRes.rows.find(r => r.username === session.usernameA.toLowerCase())?.id;
      const uidB = uidRes.rows.find(r => r.username === session.usernameB.toLowerCase())?.id;
      if (!uidA || !uidB) { tradeSessions.delete(sessionId); return ack && ack({ error: 'Kullanıcı bulunamadı.' }); }
      const invAres = await pool.query('SELECT inventory FROM users WHERE id=$1', [uidA]);
      const invBres = await pool.query('SELECT inventory FROM users WHERE id=$1', [uidB]);
      let invA = invAres.rows[0].inventory, invB = invBres.rows[0].inventory;
      const stillHas = (inv, offer) => offer.every(o => { const row = inv.find(i => i.id === o.id); return row && row.count >= o.count; });
      if (!stillHas(invA, session.offerA) || !stillHas(invB, session.offerB)) {
        tradeSessions.delete(sessionId);
        io.to(session.socketA).emit('trade:cancelled', { sessionId, reason: 'Eşyalar artık yeterli değil, trade iptal edildi.' });
        io.to(session.socketB).emit('trade:cancelled', { sessionId, reason: 'Eşyalar artık yeterli değil, trade iptal edildi.' });
        return ack && ack({ ok: false });
      }
      session.offerA.forEach(o => invRemove(invA, o.id, o.count));
      session.offerB.forEach(o => invRemove(invB, o.id, o.count));
      session.offerB.forEach(o => invAdd(invA, o.id, o.count));
      session.offerA.forEach(o => invAdd(invB, o.id, o.count));
      await persistUserRow(uidA, { inventory: invA });
      await persistUserRow(uidB, { inventory: invB });
      io.to(session.socketA).emit('trade:completed', { sessionId, yourInventory: invA });
      io.to(session.socketB).emit('trade:completed', { sessionId, yourInventory: invB });
      tradeSessions.delete(sessionId);
      ack && ack({ ok: true, done: true });
    });

    socket.on('trade:cancel', ({ sessionId }, ack) => {
      const session = tradeSessions.get(sessionId);
      if (!session) return ack && ack({ ok: true });
      io.to(session.socketA).emit('trade:cancelled', { sessionId, reason: 'Karşı taraf trade\'i iptal etti.' });
      io.to(session.socketB).emit('trade:cancelled', { sessionId, reason: 'Karşı taraf trade\'i iptal etti.' });
      tradeSessions.delete(sessionId);
      activeTradeId = null;
      ack && ack({ ok: true });
    });

    socket.on('friend:add', async ({ username }, ack) => {
      if (!ctx) return;
      const target = String(username || '').toLowerCase();
      if (target === ctx.username) return ack && ack({ error: 'Kendini ekleyemezsin.' });
      const r = await pool.query('SELECT id FROM users WHERE username=$1', [target]);
      if (!r.rows.length) return ack && ack({ error: 'Kullanıcı bulunamadı.' });
      const userRes = await pool.query('SELECT friends FROM users WHERE id=$1', [ctx.uid]);
      const friends = userRes.rows[0].friends || [];
      if (!friends.includes(target)) friends.push(target);
      await persistUserRow(ctx.uid, { friends });
      ack && ack({ ok: true, friends });
    });

    socket.on('disconnect', () => {
      for (const [sid, session] of tradeSessions) {
        if (session.socketA === socket.id || session.socketB === socket.id) {
          const otherSocket = session.socketA === socket.id ? session.socketB : session.socketA;
          io.to(otherSocket).emit('trade:cancelled', { sessionId: sid, reason: 'Karşı taraf bağlantıyı kesti.' });
          tradeSessions.delete(sid);
        }
      }
      if (!ctx) return;
      const live = liveWorlds.get(ctx.worldName);
      if (!live) return;
      live.players.delete(socket.id);
      io.to(`world:${ctx.worldName}`).emit('player:leave', { id: socket.id });
      if (live.players.size === 0) {
        live.evictTimer = setTimeout(async () => {
          await persistWorld(ctx.worldName).catch(console.error);
          liveWorlds.delete(ctx.worldName);
        }, EMPTY_WORLD_EVICT_MS);
      }
    });
  });
}

module.exports = { attachSocketHandlers, persistWorld };
