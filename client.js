document.addEventListener('DOMContentLoaded', () => {
    const socket = io();

    // === Variabel State & Referensi DOM ===
    let myId = null;
    let myName = '';
    let currentRoomCode = null;
    let isHost = false;

    // Semua container/layar
    const containers = {
        mainMenu: document.getElementById('main-menu-container'),
        roomSelection: document.getElementById('room-selection-container'),
        lobby: document.getElementById('lobby-container'),
        game: document.getElementById('game-container')
    };

    // Elemen Menu Utama & Room
    const nameInput = document.getElementById('name-input');
    const playButton = document.getElementById('play-button');
    const createRoomButton = document.getElementById('create-room-button');
    const joinRoomButton = document.getElementById('join-room-button');
    const roomCodeInput = document.getElementById('room-code-input');
    const backToMainMenuButton = document.getElementById('back-to-main-menu-button');

    // Elemen Lobi
    const roomCodeDisplay = document.getElementById('room-code-display');
    const lobbyPlayerList = document.getElementById('lobby-player-list');
    const startGameButton = document.getElementById('start-game-button');
    const leaveRoomButton = document.getElementById('leave-room-button');
    
    // Elemen Game
    const statusMessage = document.getElementById('status-message');
    const instructionDisplay = document.getElementById('instruction-display');
    const timerDisplay = document.getElementById('timer-display');
    const platformsContainer = document.getElementById('platforms-container');
    const controlsContainer = document.getElementById('controls-container');
    let roundTimerInterval;

    // === Fungsi Navigasi & Tampilan ===

    // Fungsi untuk berpindah antar layar
    function showContainer(containerId) {
        Object.values(containers).forEach(container => {
            container.classList.remove('active');
        });
        if (containers[containerId]) {
            containers[containerId].classList.add('active');
        }
    }

    // Fungsi untuk merender daftar pemain di lobi
    function updateLobbyView(players, hostId) {
        lobbyPlayerList.innerHTML = '';
        isHost = (myId === hostId);

        Object.values(players).forEach(player => {
            const li = document.createElement('li');
            li.textContent = player.name;
            if (player.id === myId) li.classList.add('me');
            if (player.id === hostId) li.textContent += ' 👑 (Host)';
            lobbyPlayerList.appendChild(li);
        });

        // Tampilkan/sembunyikan tombol start game untuk host
        startGameButton.style.display = isHost ? 'block' : 'none';
    }

    // Fungsi untuk merender platform pemain di dalam game
    function renderGamePlayers(players) {
        platformsContainer.innerHTML = '';
        const sortedPlayers = Object.values(players).sort((a, b) => a.id.localeCompare(b.id));

        sortedPlayers.forEach(player => {
            const platform = document.createElement('div');
            platform.id = `platform-${player.id}`;
            platform.className = 'platform';
            platform.textContent = player.name;
            if (!player.active) platform.classList.add('eliminated');
            if (player.id === myId) platform.classList.add('me');
            platformsContainer.appendChild(platform);
        });
    }

    // === Event Listener untuk Tombol ===

    playButton.addEventListener('click', () => {
        const name = nameInput.value.trim();
        if (name.length > 0 && name.length <= 10) {
            myName = name;
            showContainer('roomSelection');
        } else {
            alert('Nama harus diisi (1-10 karakter).');
        }
    });

    backToMainMenuButton.addEventListener('click', () => {
        showContainer('mainMenu');
    });

    createRoomButton.addEventListener('click', () => {
        socket.emit('createRoom', { name: myName });
    });

    joinRoomButton.addEventListener('click', () => {
        const roomCode = roomCodeInput.value.trim();
        if (roomCode.length === 5) {
            socket.emit('joinRoom', { name: myName, roomCode: roomCode });
        } else {
            alert('Kode room harus 5 karakter.');
        }
    });
    
    leaveRoomButton.addEventListener('click', () => {
        socket.emit('leaveRoom');
        currentRoomCode = null;
        showContainer('roomSelection');
    });
    
    startGameButton.addEventListener('click', () => {
        if (isHost) {
            socket.emit('startGame');
        }
    });
    
    controlsContainer.addEventListener('click', (e) => {
        if (controlsContainer.classList.contains('disabled')) return;
        const button = e.target.closest('.control-btn');
        if (button) {
            const type = button.dataset.type;
            const value = button.dataset.value;
            socket.emit('playerInput', { type, value });
        }
    });


    // === Socket.io Event Handlers ===

    socket.on('connect', () => {
        myId = socket.id;
        showContainer('mainMenu'); // Tampilkan menu utama saat terhubung
    });

    socket.on('error', (data) => {
        alert(`Error: ${data.message}`);
    });

    // Event Lobi & Room
    socket.on('roomCreated', (data) => {
        currentRoomCode = data.roomCode;
        roomCodeDisplay.textContent = currentRoomCode;
        showContainer('lobby');
    });
    
    socket.on('joinSuccess', () => {
        currentRoomCode = roomCodeInput.value.toUpperCase();
        roomCodeDisplay.textContent = currentRoomCode;
        showContainer('lobby');
    });

    socket.on('updateLobby', (data) => {
        updateLobbyView(data.players, data.hostId);
    });

    // Event Game
    socket.on('countdown', (count) => {
        showContainer('game'); // Pindah ke layar game saat countdown
        statusMessage.textContent = `Game starts in...`;
        instructionDisplay.textContent = count;
        instructionDisplay.style.color = '#e94560';
    });

    socket.on('newRound', (data) => {
        renderGamePlayers(data.players || {});
        statusMessage.textContent = `Round ${data.round}`;
        instructionDisplay.style.textShadow = '2px 2px 4px #000';
        instructionDisplay.textContent = data.instruction.value.toUpperCase();
        instructionDisplay.style.color = data.instruction.type === 'color' ? data.instruction.value : '#ffffff';
        document.querySelectorAll('.platform.responded').forEach(p => p.classList.remove('responded'));
        controlsContainer.classList.remove('disabled');
    });
    
    socket.on('updatePlayers', (players) => {
        renderGamePlayers(players);
    });

    socket.on('playerResponded', (playerId) => {
        const platform = document.getElementById(`platform-${playerId}`);
        if (platform) platform.classList.add('responded');
    });

    socket.on('inputSuccess', () => {
        controlsContainer.classList.add('disabled');
    });

    socket.on('roundResult', (data) => {
        controlsContainer.classList.add('disabled');
        if (data.eliminatedPlayerId) {
            statusMessage.textContent = `${data.eliminatedPlayerName} tereliminasi!`;
        } else {
            statusMessage.textContent = `Round Selesai!`;
        }
    });

    socket.on('gameOver', (data) => {
        controlsContainer.classList.add('disabled');
        statusMessage.textContent = 'Game Selesai!';
        if (data.winnerId) {
            instructionDisplay.textContent = `Pemenangnya adalah ${data.winnerName}!`;
            const winnerPlatform = document.getElementById(`platform-${data.winnerId}`);
            if(winnerPlatform) winnerPlatform.style.borderColor = 'gold';
        } else {
            instructionDisplay.textContent = 'Tidak ada pemenang.';
        }
    });
    
    socket.on('gameReset', (players) => {
        statusMessage.textContent = "Kembali ke lobi...";
        setTimeout(() => {
            showContainer('lobby');
        }, 3000);
    });
});