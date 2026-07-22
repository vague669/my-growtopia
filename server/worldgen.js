const WORLD_W = 100;
const WORLD_H = 34;

function newWorldTiles() {
  const tiles = [];
  for (let y = 0; y < WORLD_H; y++) {
    const row = [];
    for (let x = 0; x < WORLD_W; x++) {
      let id = null;
      if (y >= WORLD_H - 9) {
        id = (y === WORLD_H - 9) ? 'grassdirt' : (y > WORLD_H - 4 ? 'cave' : 'dirt');
      }
      if (y > WORLD_H - 4 && y < WORLD_H - 1 && Math.random() < 0.09) id = 'crystal';
      if (y === WORLD_H - 1) id = 'bedrock';
      row.push(id);
    }
    tiles.push(row);
  }
  return tiles;
}

const DOOR_TX = Math.floor(WORLD_W/2), DOOR_TY = WORLD_H-10;

module.exports = { newWorldTiles, WORLD_W, WORLD_H, DOOR_TX, DOOR_TY };
