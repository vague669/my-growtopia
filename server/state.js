// Açık dünyaların bellek-içi canlı önbelleği.
// tiles/plants/drops sıkça değişir; her değişiklikte DB'ye yazmak yerine
// burada tutulur, periyodik olarak (ve dünya boşalınca) DB'ye "flush" edilir.
const liveWorlds = new Map(); // name -> { id, ownerId, tiles, plants, drops, locked, lockType, access, dirty, players: Map(socketId -> {uid,username,x,y,dir,anim,worn}) }
const tradeSessions = new Map(); // sessionId -> { socketA, socketB, uidA, uidB, usernameA, usernameB, offerA:[], offerB:[], readyA, readyB, confirmedA, confirmedB, reviewPhase }

let ioRef = null;
function setIO(io) { ioRef = io; }
function getIO() { return ioRef; }

module.exports = { liveWorlds, tradeSessions, setIO, getIO };
