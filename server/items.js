// Sunucu tarafı eşya kataloğu — client'taki ITEMS objesiyle birebir eşleşir.
// Loot/hasar/erişim kararları ARTIK BURADA (client'a güvenilmiyor).
const ITEMS = {
  dirt:       { name: 'Toprak', type: 'block', hp: 3, gemDrop: [1, 3], seedDropChance: 0.26, seedDrop: 'seed_pepper' },
  grassdirt:  { name: 'Çimen Toprağı', type: 'block', hp: 3, gemDrop: [1, 3], seedDropChance: 0.28, seedDrop: 'seed_pepper' },
  cave:       { name: 'Kaya', type: 'block', hp: 5, gemDrop: [2, 5], seedDropChance: 0.16, seedDrop: 'seed_rare' },
  crystal:    { name: 'Kristal Cevher', type: 'block', hp: 6, gemDrop: [4, 9], seedDropChance: 0.4, seedDrop: 'seed_rare' },
  bedrock:    { name: 'Sağlam Blok', type: 'block', hp: 9999, unbreak: true },
  worldlock:  { name: 'World Lock', type: 'lock', hp: 2, special: 'lock' },
  fist:       { name: 'Yumruk', type: 'tool' },
  wings_basic:{ name: 'Temel Kanat', type: 'wings', wearable: true },
  wings_fire:{ name: 'Alev Kanadı', type: 'wings', wearable: true },
  wings_crystal:{ name: 'Kristal Kanat', type: 'wings', wearable: true },
  wings_shadow:{ name: 'Gölge Kanadı', type: 'wings', wearable: true },
  seed_pepper:{ name: 'Biber Tohumu', type: 'seed', growSeconds: 16, rarity: 1, fruit: 'fruit_pepper' },
  seed_rare:  { name: 'Nadir Tohum', type: 'seed', growSeconds: 45, rarity: 6, fruit: 'fruit_rare' },
  fruit_pepper:{ name: 'Biber', type: 'fruit' },
  fruit_rare: { name: 'Nadir Meyve', type: 'fruit' },
  gem:        { name: 'Gem', type: 'currency' },

  // --- Katmanlı birleştirme (craft) ağacı ---
  // Katman 1: temel elementler
  elem_dirt:  { name: 'Toprak Özü', type: 'element', tier: 1, color: 0x8b5a2b },
  elem_water: { name: 'Su Özü', type: 'element', tier: 1, color: 0x4ac1ff },
  elem_stone: { name: 'Taş Özü', type: 'element', tier: 1, color: 0x8a8a8a },
  elem_lava:  { name: 'Lav Özü', type: 'element', tier: 1, color: 0xff5a1a },
  elem_sand:  { name: 'Kum Özü', type: 'element', tier: 1, color: 0xe8d18a },
  // Katman 2: doğa ve inşa
  elem_wood:  { name: 'Tahta Özü', type: 'element', tier: 2, color: 0x9a6b3a },
  elem_volcanic:{ name: 'Volkanik Taş Özü', type: 'element', tier: 2, color: 0x5a3a3a },
  elem_glass: { name: 'Cam Özü', type: 'element', tier: 2, color: 0xaeeaff },
  // Katman 3: madenler ve basit teknoloji
  elem_iron:  { name: 'Demir Blok Özü', type: 'element', tier: 3, color: 0xc7c7d1 },
  elem_brick: { name: 'Tuğla Özü', type: 'element', tier: 3, color: 0xb04a2f },
  elem_coal:  { name: 'Kömür Özü', type: 'element', tier: 3, color: 0x2b2b2b },
  // Katman 4: PixelBomb fantezi/enerji
  elem_gold:  { name: 'Altın Blok Özü', type: 'element', tier: 4, color: 0xffd93a },
  elem_crystal:{ name: 'Kristal Özü', type: 'element', tier: 4, color: 0xd88bff },
  elem_gunpowder:{ name: 'Barut Bloğu Özü', type: 'element', tier: 4, color: 0x3a2a2a },
  elem_neon:  { name: 'Sarı Neon Blok Özü', type: 'element', tier: 4, color: 0xfff23a },

  // --- Metalurji ağacı (seed pack'ten çıkan hammaddeler + torna makinesi ürünleri) ---
  seed_stone_common:  { name: 'Taş Tohumu', type: 'seed', growSeconds: 10, rarity: 1, fruit: 'ore_stone' },
  seed_crystal_common:{ name: 'Kristal Blok Tohumu', type: 'seed', growSeconds: 20, rarity: 3, fruit: 'ore_crystal' },
  seed_copper: { name: 'Bakır Tohumu', type: 'seed', growSeconds: 30, rarity: 4, fruit: 'ore_copper' },
  seed_iron:   { name: 'Demir Tohumu', type: 'seed', growSeconds: 30, rarity: 4, fruit: 'ore_iron' },
  seed_aluminum:{ name: 'Alüminyum Tohumu', type: 'seed', growSeconds: 40, rarity: 6, fruit: 'ore_aluminum' },
  seed_gold:   { name: 'Altın Tohumu', type: 'seed', growSeconds: 50, rarity: 8, fruit: 'ore_gold' },
  seed_coal:   { name: 'Kömür Tohumu', type: 'seed', growSeconds: 25, rarity: 3, fruit: 'ore_coal' },
  ore_stone:  { name: 'Taş Cevheri', type: 'material', color: 0x9a9aa2 },
  ore_crystal:{ name: 'Kristal Cevheri', type: 'material', color: 0xd88bff },
  ore_copper: { name: 'Bakır Cevheri', type: 'material', color: 0xd6793a },
  ore_iron:   { name: 'Demir Cevheri', type: 'material', color: 0xb7b7c0 },
  ore_aluminum:{ name: 'Alüminyum Cevheri', type: 'material', color: 0xd8d8e0 },
  ore_gold:   { name: 'Altın Cevheri', type: 'material', color: 0xffd93a },
  ore_coal:   { name: 'Kömür Cevheri', type: 'material', color: 0x2b2b2b },
  // alaşımlar
  alloy_steel:   { name: 'Çelik', type: 'material', color: 0x8a8a99 },
  alloy_alumbronze:{ name: 'Alüminyum Bronzu', type: 'material', color: 0xc98a4a },
  alloy_duralumin:{ name: 'Duralüminyum', type: 'material', color: 0xb8c4d0 },
  alloy_processor:{ name: 'Elektronik İşlemci', type: 'material', color: 0xffd93a },
  // torna makinesi (lathe) ürünleri — nihai eşyalar
  item_buzzsaw: { name: 'Döner Testere Blok', type: 'block', hp: 8, color: 0x9a9aa2 },
  item_gun:     { name: 'Silah', type: 'tool', color: 0x7a7a85 },
  item_robot_armor:{ name: 'Robot Zırh', type: 'wearable_armor', wearable: true, color: 0xb8c4d0 },
  item_metal_glove:{ name: 'Metal Eldiven', type: 'wearable_armor', wearable: true, color: 0x8a8a99 },
  lathe: { name: 'Torna Bloğu', type: 'block', hp: 6, color: 0x6a6a75, unbreakByFist: false },

  seedpack: { name: 'Seed Pack (100x)', type: 'consumable', color: 0xffd93a },
};

// eleman birleştirme tarifleri — anahtar: eşya id'leri alfabetik sıralı '+' ile birleşik (2 veya 3 girdi olabilir)
const CRAFT_RECIPES = {
  'elem_dirt+elem_water': 'elem_wood',
  'elem_lava+elem_stone': 'elem_volcanic',
  'elem_lava+elem_sand': 'elem_glass',
  'elem_stone+elem_volcanic': 'elem_iron',
  'elem_dirt+elem_lava': 'elem_brick',
  'elem_dirt+elem_wood': 'elem_coal',
  'elem_iron+elem_lava': 'elem_gold',
  'elem_glass+elem_volcanic': 'elem_crystal',
  'elem_coal+elem_lava': 'elem_gunpowder',
  'elem_glass+elem_gold': 'elem_neon',
  // metalurji: hammadde cevherleri -> alaşımlar
  'ore_coal+ore_iron': 'alloy_steel',
  'ore_aluminum+ore_copper': 'alloy_alumbronze',
  'ore_aluminum+ore_copper+ore_iron': 'alloy_duralumin',
  'ore_copper+ore_gold': 'alloy_processor',
  // torna makinesi: alaşımlar -> nihai ürünler
  'alloy_steel+ore_copper+ore_iron': 'item_buzzsaw',
  'alloy_duralumin+alloy_steel': 'item_gun',
  'alloy_duralumin+alloy_steel+ore_gold': 'item_robot_armor',
  'alloy_alumbronze+alloy_steel': 'item_metal_glove',
};
function recipeKey(ids) { return [...ids].sort().join('+'); }
function craftResult(ids) { return CRAFT_RECIPES[recipeKey(ids)] || null; }
const LATHE_ONLY_RESULTS = new Set(['item_buzzsaw', 'item_gun', 'item_robot_armor', 'item_metal_glove']);

const STORE_ITEMS = [
  { id: 'worldlock', price: 150 },
  { id: 'wings_basic', price: 100 },
  { id: 'wings_fire', price: 220 },
  { id: 'wings_crystal', price: 220 },
  { id: 'wings_shadow', price: 260 },
  { id: 'seed_rare', price: 12, qty: 5 },
  { id: 'seed_pepper', price: 4, qty: 5 },
  { id: 'dirt', price: 1, qty: 50 },
  { id: 'elem_dirt', price: 2, qty: 3 },
  { id: 'elem_water', price: 2, qty: 3 },
  { id: 'elem_stone', price: 2, qty: 3 },
  { id: 'elem_lava', price: 3, qty: 3 },
  { id: 'elem_sand', price: 2, qty: 3 },
  { id: 'seedpack', price: 60, qty: 1 },
  { id: 'lathe', price: 300, qty: 1 },
];

// Seed Pack açılınca çıkan 100 tohumun dağılımı (istenen oranlara göre)
const SEEDPACK_TABLE = [
  { id: 'seed_copper', count: 10 },
  { id: 'seed_iron', count: 10 },
  { id: 'seed_aluminum', count: 5 },
  { id: 'seed_gold', count: 5 },
  { id: 'seed_coal', count: 10 },
  { id: 'seed_crystal_common', count: 20 },
  { id: 'seed_stone_common', count: 40 },
]; // toplam 100

function randInt(a, b) { return Math.floor(Math.random() * (b - a + 1)) + a; }

module.exports = { ITEMS, STORE_ITEMS, randInt, CRAFT_RECIPES, craftResult, SEEDPACK_TABLE, LATHE_ONLY_RESULTS };
