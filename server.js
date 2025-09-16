const express = require('express');
const http = require('http');
const socketIo = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

const PORT = process.env.PORT || 3000;

app.use(express.static('public'));

// Mengganti state global dengan objek untuk menampung semua room
let rooms = {};

const GAME_CONFIG = {
  MIN_PLAYERS: 2,
  COUNTDOWN_SECONDS: 5,
  ROUND_TIME_SECONDS: 5,
  ROUND_INTERVAL_SECONDS: 3,
  INSTRUCTIONS: [
    { type: 'color', value: 'red' }, { type: 'color', value: 'blue' },
    { type: 'color', value: 'green' }, { type: 'color', value: 'yellow' },
    { type: 'shape', value: 'triangle' }, { type: 'shape', value: 'square' },
    { type: 'shape', value: 'circle' },
  ],
};

// Fungsi untuk membuat kode room acak
function generateRoomCode() {
    let code = '';
    const chars = 'ABCDEFGHIJKLMNPQRSTUVWXYZ123456789'; // Dihilangkan O dan 0
    for (let i = 0; i < 5; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    // Pastikan kode belum ada, jika ada, buat lagi (kemungkinan sangat kecil)
    return rooms[code] ? generateRoomCode() : code;
}

// Semua fungsi game sekarang menerima `roomCode` sebagai parameter
function getActivePlayers(roomCode) {
    if (!rooms[roomCode]) return [];
    return Object.values(rooms[roomCode].players).filter(p => p.active);
}

function startGame(roomCode) {
    const room = rooms[roomCode];
    if (!room || room.gameState.status !== 'waiting') return;

    // Cek jumlah pemain
    const activePlayers = getActivePlayers(roomCode);
    if (activePlayers.length < GAME_CONFIG.MIN_PLAYERS) {
        // Kirim notifikasi ke host jika pemain tidak cukup
        io.to(room.hostId).emit('error', { message: "Pemain tidak cukup untuk memulai." });
        return;
    }
    
    // Mulai Countdown
    room.gameState.status = 'countdown';
    let countdown = GAME_CONFIG.COUNTDOWN_SECONDS;
    
    room.gameLoopInterval = setInterval(() => {
        io.to(roomCode).emit('countdown', countdown);
        countdown--;
        if (countdown < 0) {
            clearInterval(room.gameLoopInterval);
            startRound(roomCode);
        }
    }, 1000);
}

function startRound(roomCode) {
    const room = rooms[roomCode];
    if (!room) return;

    const activePlayers = getActivePlayers(roomCode);
    if (activePlayers.length <= 1) {
        endGame(roomCode);
        return;
    }

    room.gameState.status = 'in-progress';
    room.gameState.round++;
    room.roundResponses = [];
    Object.values(room.players).forEach(p => p.responded = false);

    const randomIndex = Math.floor(Math.random() * GAME_CONFIG.INSTRUCTIONS.length);
    room.gameState.currentInstruction = GAME_CONFIG.INSTRUCTIONS[randomIndex];

    io.to(roomCode).emit('newRound', {
        round: room.gameState.round,
        instruction: room.gameState.currentInstruction,
        duration: GAME_CONFIG.ROUND_TIME_SECONDS
    });

    room.roundTimeout = setTimeout(() => endRound(roomCode), GAME_CONFIG.ROUND_TIME_SECONDS * 1000);
}

function endRound(roomCode) {
    const room = rooms[roomCode];
    if (!room || room.gameState.status !== 'in-progress') return;

    room.gameState.status = 'round-over';
    
    const activePlayers = getActivePlayers(roomCode);
    const respondedPlayersIds = room.roundResponses.map(res => res.playerId);
    const nonResponders = activePlayers.filter(p => !respondedPlayersIds.includes(p.id));

    let eliminatedPlayer = null;
    if (nonResponders.length > 0) {
        eliminatedPlayer = nonResponders[Math.floor(Math.random() * nonResponders.length)];
    } else if (room.roundResponses.length > 0 && activePlayers.length > 1) {
        const lastResponderId = room.roundResponses[room.roundResponses.length - 1].playerId;
        eliminatedPlayer = room.players[lastResponderId];
    }

    if (eliminatedPlayer) {
        room.players[eliminatedPlayer.id].active = false;
    }

    io.to(roomCode).emit('roundResult', {
        eliminatedPlayerId: eliminatedPlayer ? eliminatedPlayer.id : null,
        eliminatedPlayerName: eliminatedPlayer ? eliminatedPlayer.name : null
    });

    io.to(roomCode).emit('updatePlayers', room.players);

    if (getActivePlayers(roomCode).length <= 1) {
        endGame(roomCode);
    } else {
        setTimeout(() => startRound(roomCode), GAME_CONFIG.ROUND_INTERVAL_SECONDS * 1000);
    }
}

function endGame(roomCode) {
    const room = rooms[roomCode];
    if (!room) return;

    room.gameState.status = 'game-over';
    clearTimeout(room.roundTimeout);
    clearInterval(room.gameLoopInterval);

    const winner = getActivePlayers(roomCode)[0];
    io.to(roomCode).emit('gameOver', { 
        winnerId: winner ? winner.id : null,
        winnerName: winner ? winner.name : null 
    });

    // Reset game setelah beberapa detik, kembali ke lobi
    setTimeout(() => resetGameToLobby(roomCode), 10000);
}

function resetGameToLobby(roomCode) {
    const room = rooms[roomCode];
    if (!room) return;

    room.gameState = { status: 'waiting', round: 0, currentInstruction: null };
    room.roundResponses = [];
    clearTimeout(room.roundTimeout);
    clearInterval(room.gameLoopInterval);

    for (const playerId in room.players) {
        room.players[playerId].active = true;
        room.players[playerId].responded = false;
    }
    
    io.to(roomCode).emit('gameReset', room.players); // Kirim event baru untuk kembali ke lobi
    io.to(roomCode).emit('updateLobby', { players: room.players, hostId: room.hostId });
}


// MAIN CONNECTION LOGIC
io.on('connection', (socket) => {
    
    // Player membuat room baru
    socket.on('createRoom', (data) => {
        const playerName = data.name.trim();
        const roomCode = generateRoomCode();
        socket.join(roomCode);
        socket.roomCode = roomCode; // Simpan kode room di socket untuk referensi

        rooms[roomCode] = {
            players: {},
            hostId: socket.id,
            gameState: { status: 'waiting', round: 0, currentInstruction: null },
            roundResponses: [],
            roundTimeout: null,
            gameLoopInterval: null,
        };

        rooms[roomCode].players[socket.id] = { id: socket.id, name: playerName, active: true };
        
        socket.emit('roomCreated', { roomCode: roomCode });
        io.to(roomCode).emit('updateLobby', { players: rooms[roomCode].players, hostId: rooms[roomCode].hostId });
    });

    // Player bergabung ke room yang ada
    socket.on('joinRoom', (data) => {
        const roomCode = data.roomCode.toUpperCase();
        const playerName = data.name.trim();
        const room = rooms[roomCode];

        if (!room) {
            socket.emit('error', { message: 'Room tidak ditemukan.' });
            return;
        }
        if (room.gameState.status !== 'waiting') {
            socket.emit('error', { message: 'Game sudah dimulai, tidak bisa bergabung.' });
            return;
        }

        socket.join(roomCode);
        socket.roomCode = roomCode;
        room.players[socket.id] = { id: socket.id, name: playerName, active: true };

        socket.emit('joinSuccess');
        io.to(roomCode).emit('updateLobby', { players: room.players, hostId: room.hostId });
    });
    
    // Host memulai game
    socket.on('startGame', () => {
        const roomCode = socket.roomCode;
        const room = rooms[roomCode];
        if (room && room.hostId === socket.id) {
            startGame(roomCode);
        }
    });

    // Player mengirim input jawaban
    socket.on('playerInput', (input) => {
        const roomCode = socket.roomCode;
        const room = rooms[roomCode];
        if (!room) return;
        const player = room.players[socket.id];

        if (room.gameState.status !== 'in-progress' || !player || !player.active || player.responded) {
            return;
        }

        if (input.type === room.gameState.currentInstruction.type && input.value === room.gameState.currentInstruction.value) {
            player.responded = true;
            room.roundResponses.push({ playerId: socket.id, timestamp: Date.now() });
            socket.emit('inputSuccess');
            io.to(roomCode).emit('playerResponded', socket.id);

            const activePlayers = getActivePlayers(roomCode);
            if (room.roundResponses.length >= activePlayers.length - 1 && activePlayers.length > 1) {
                clearTimeout(room.roundTimeout);
                endRound(roomCode);
            }
        } else {
            player.active = false;
            io.to(roomCode).emit('updatePlayers', room.players);
            clearTimeout(room.roundTimeout);
            endRound(roomCode);
        }
    });
    
    // Player keluar dari room
    socket.on('leaveRoom', () => {
        handleDisconnect(socket);
    });

    // Player disconnect
    socket.on('disconnect', () => {
        handleDisconnect(socket);
    });
});

function handleDisconnect(socket) {
    const roomCode = socket.roomCode;
    if (!roomCode || !rooms[roomCode]) return;
    
    const room = rooms[roomCode];
    delete room.players[socket.id];

    // Jika room kosong, hapus room
    if (Object.keys(room.players).length === 0) {
        delete rooms[roomCode];
        return;
    }
    
    // Jika host yang keluar, pilih host baru
    if (socket.id === room.hostId) {
        room.hostId = Object.keys(room.players)[0]; // Jadikan pemain pertama sebagai host baru
    }

    // Jika game sedang berjalan dan pemain kurang
    if (room.gameState.status !== 'waiting' && getActivePlayers(roomCode).length < GAME_CONFIG.MIN_PLAYERS) {
        resetGameToLobby(roomCode);
    } else {
        // Update lobi untuk semua pemain di room
        io.to(roomCode).emit('updateLobby', { players: room.players, hostId: room.hostId });
        io.to(roomCode).emit('updatePlayers', room.players);
    }
}


server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});