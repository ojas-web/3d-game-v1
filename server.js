const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.static('public'));

const players = new Map();
const bullets = new Map();

const WORLD_SIZE = { width: 2400, height: 1400 };
const PLAYER_SPEED = 340;
const BULLET_SPEED = 850;
const BULLET_LIFETIME = 1500;
const TICK_RATE = 1000 / 60;
const PLAYER_RADIUS = 18;
const BULLET_RADIUS = 5;
const START_HEALTH = 100;

let bulletIdCounter = 0;

function randomSpawn() {
  return {
    x: 100 + Math.random() * (WORLD_SIZE.width - 200),
    y: 100 + Math.random() * (WORLD_SIZE.height - 200)
  };
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

io.on('connection', (socket) => {
  const spawn = randomSpawn();
  players.set(socket.id, {
    id: socket.id,
    x: spawn.x,
    y: spawn.y,
    angle: 0,
    name: `Pilot-${socket.id.slice(0, 4)}`,
    health: START_HEALTH,
    score: 0,
    input: { up: false, down: false, left: false, right: false },
    lastShotAt: 0
  });

  socket.emit('welcome', {
    id: socket.id,
    world: WORLD_SIZE,
    playerRadius: PLAYER_RADIUS
  });

  socket.on('set_name', (name) => {
    const p = players.get(socket.id);
    if (!p) return;
    if (typeof name === 'string') {
      p.name = name.trim().slice(0, 18) || p.name;
    }
  });

  socket.on('input', (input) => {
    const p = players.get(socket.id);
    if (!p || typeof input !== 'object') return;
    p.input = {
      up: Boolean(input.up),
      down: Boolean(input.down),
      left: Boolean(input.left),
      right: Boolean(input.right)
    };
    if (typeof input.angle === 'number') {
      p.angle = input.angle;
    }
  });

  socket.on('shoot', ({ angle }) => {
    const p = players.get(socket.id);
    if (!p) return;

    const now = Date.now();
    const cooldown = 140;
    if (now - p.lastShotAt < cooldown) return;
    p.lastShotAt = now;

    const id = `b${++bulletIdCounter}`;
    const fireAngle = typeof angle === 'number' ? angle : p.angle;

    bullets.set(id, {
      id,
      owner: p.id,
      x: p.x + Math.cos(fireAngle) * (PLAYER_RADIUS + 4),
      y: p.y + Math.sin(fireAngle) * (PLAYER_RADIUS + 4),
      vx: Math.cos(fireAngle) * BULLET_SPEED,
      vy: Math.sin(fireAngle) * BULLET_SPEED,
      bornAt: now
    });
  });

  socket.on('disconnect', () => {
    players.delete(socket.id);
  });
});

function respawn(player) {
  const spawn = randomSpawn();
  player.x = spawn.x;
  player.y = spawn.y;
  player.health = START_HEALTH;
}

let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min((now - lastTick) / 1000, 0.05);
  lastTick = now;

  for (const player of players.values()) {
    let dx = 0;
    let dy = 0;
    if (player.input.up) dy -= 1;
    if (player.input.down) dy += 1;
    if (player.input.left) dx -= 1;
    if (player.input.right) dx += 1;

    if (dx !== 0 || dy !== 0) {
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      player.x += dx * PLAYER_SPEED * dt;
      player.y += dy * PLAYER_SPEED * dt;
      player.x = clamp(player.x, PLAYER_RADIUS, WORLD_SIZE.width - PLAYER_RADIUS);
      player.y = clamp(player.y, PLAYER_RADIUS, WORLD_SIZE.height - PLAYER_RADIUS);
    }
  }

  for (const [id, bullet] of bullets.entries()) {
    bullet.x += bullet.vx * dt;
    bullet.y += bullet.vy * dt;

    const expired = now - bullet.bornAt > BULLET_LIFETIME;
    const outOfBounds =
      bullet.x < -20 ||
      bullet.y < -20 ||
      bullet.x > WORLD_SIZE.width + 20 ||
      bullet.y > WORLD_SIZE.height + 20;

    if (expired || outOfBounds) {
      bullets.delete(id);
      continue;
    }

    for (const target of players.values()) {
      if (target.id === bullet.owner) continue;
      const dist = Math.hypot(target.x - bullet.x, target.y - bullet.y);
      if (dist <= PLAYER_RADIUS + BULLET_RADIUS) {
        target.health -= 25;
        bullets.delete(id);

        if (target.health <= 0) {
          const killer = players.get(bullet.owner);
          if (killer) killer.score += 1;
          respawn(target);
        }
        break;
      }
    }
  }

  io.emit('state', {
    players: [...players.values()].map((p) => ({
      id: p.id,
      x: p.x,
      y: p.y,
      angle: p.angle,
      name: p.name,
      health: p.health,
      score: p.score
    })),
    bullets: [...bullets.values()].map((b) => ({
      x: b.x,
      y: b.y
    })),
    world: WORLD_SIZE
  });
}, TICK_RATE);

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Multiplayer shooter running at http://localhost:${PORT}`);
});
